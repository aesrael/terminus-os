#!/usr/bin/env python3
"""Delegate: hand a bounded task to a cheap, short-lived worker model and get its hand-off back in this chat.

  delegate.py "task" [--context "brief" | --context-file f] [--files a,b] [--model luna|haiku|<id>]
                     [--backend codex|claude] [--review auto|always|never] [--label text] [--chat id] [--wait]

Tool only: no server changes. The worker runs headless and ephemeral (codex exec --ephemeral /
claude -p --no-session-persistence) in the background; on finish its structured hand-off is posted to the
chat through /api/inbox (the same path as reminders). The main agent reads it there and decides: accept,
review/fix, or delegate again. See SKILL.md."""
import argparse, json, os, queue, re, subprocess, sys, threading, time, urllib.request
from pathlib import Path

HOME = Path.home()
TOKEN_FILE = HOME / ".config/terminus/browser/token"
STATE = HOME / ".config/terminus/delegate"
INBOX = "http://127.0.0.1:9009/api/inbox"
TIMEOUT_S = 45 * 60
CHEAP = ["luna", "nano", "mini", "haiku", "flash", "lite", "small"]

HANDOFF_RULES = """When you are done, end your final message with exactly one fenced block:

```handoff
{"summary": "2-4 sentences: what you did and the outcome",
 "changedFiles": ["paths you changed"],
 "checks": ["commands or tests you ran, with pass/fail"],
 "unresolved": ["anything left open or uncertain"],
 "needsReview": true}
```
needsReview: true if you changed code, were unsure, or hit a decision someone else should make; false only for
read-only or trivially verified work. Do not commit, push, restart services, message anyone or install software."""


# ---------- pure helpers (tested in test_delegate.py) ----------

def own_backend(env):
    """The calling agent's backend and app chat id from its environment."""
    ab = env.get("TERMINUS_AGENTBOOK", "")
    if ab.startswith("claude/"):
        return "claude", ab.split("/", 1)[1]
    if env.get("CODEX_THREAD_ID"):
        return "codex", ""
    return "", ""


def pick_codex_model(slugs, requested):
    """A named model (exact, then fragment) or the cheapest-looking one; None if nothing matches."""
    want = (requested or "").strip().lower()
    if want and want not in ("cheap", "cheapest"):
        return next((s for s in slugs if s.lower() == want), None) or next((s for s in slugs if want in s.lower()), None)
    for marker in CHEAP:
        hit = next((s for s in slugs if marker in s.lower()), None)
        if hit:
            return hit
    return None


def prompt_for(spec):
    parts = [f"You are a worker agent. The main agent of a chat delegated this task to you.\n\nTask:\n{spec['task']}"]
    if spec.get("files"):
        parts.append("Relevant files:\n" + "\n".join(f"- {f}" for f in spec["files"]))
    if spec.get("context"):
        parts.append("Brief from the main agent (orientation; the task above is what to do):\n" + spec["context"])
    parts.append(f"Working directory: {spec['cwd']}. Stay inside the task; keep changes minimal.\n\n{HANDOFF_RULES}")
    return "\n\n".join(parts)


def argv_for(spec, out_file):
    m = spec.get("model") or ""
    if spec["backend"] == "codex":
        cmd = ["codex", "exec", "--json", "--skip-git-repo-check", "--ephemeral", "-s", "workspace-write", "-C", spec["cwd"], "-o", out_file]
        return cmd + (["-m", m] if m else []) + ["-"]  # prompt on stdin
    if spec["backend"] == "claude":
        # Same permissions as the main Claude agent (server backends/claude.ts): full by default,
        # TERMINUS_CLAUDE_YOLO=0 restores the guarded mode (edits only, commands refused).
        perms = ["--permission-mode", "acceptEdits"] if os.environ.get("TERMINUS_CLAUDE_YOLO") == "0" else ["--dangerously-skip-permissions"]
        cmd = [claude_bin(), "-p", "--no-session-persistence", *perms, "--output-format", "stream-json", "--verbose"]
        return cmd + (["--model", m] if m else [])  # prompt on stdin
    return None


def claude_bin():
    """The Claude CLI to run: TERMINUS_CLAUDE_BIN first, then the usual install paths."""
    for c in (os.environ.get("TERMINUS_CLAUDE_BIN", ""), str(HOME / ".local/claude-bin/claude"), "/usr/local/bin/claude"):
        if c and os.access(c, os.X_OK):
            return c
    return "claude"


def parse_handoff(out):
    """The last ```handoff/```json block with a summary; else a review-needed fallback carrying the text."""
    for b in reversed(re.findall(r"```(?:handoff|json)\s*\n([\s\S]*?)```", out or "")):
        try:
            o = json.loads(b)
        except ValueError:
            continue
        if not isinstance(o, dict) or not isinstance(o.get("summary"), str):
            continue
        lst = lambda v: [str(x)[:300] for x in v][:40] if isinstance(v, list) else []
        return {"summary": o["summary"][:2000], "changedFiles": lst(o.get("changedFiles")), "checks": lst(o.get("checks")),
                "unresolved": lst(o.get("unresolved")), "needsReview": o.get("needsReview") is True}
    tail = (out or "").strip()[-1500:]
    return {"summary": tail or "The worker returned no output.", "changedFiles": [], "checks": [],
            "unresolved": ["no structured hand-off returned"], "needsReview": True}


def needs_review(review, h, ok):
    if review == "never":
        return False
    return review == "always" or not ok or h["needsReview"] or bool(h["unresolved"])


def usage_from(backend, stdout):
    """Best-effort token/cost line from the worker CLI's JSON output ('' when unknown)."""
    try:
        if backend == "claude":
            o = json.loads(stdout)
            u = o.get("usage") or {}
            toks = sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"))
            cost = o.get("total_cost_usd")
            return f"{toks:,} tokens" + (f", ${cost:.3f} API-equivalent" if isinstance(cost, (int, float)) else "")
        if backend == "codex":
            tot = {"in": 0, "cached": 0, "out": 0}
            for line in stdout.splitlines():
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                u = e.get("usage") if isinstance(e, dict) else None
                if e.get("type") == "turn.completed" and isinstance(u, dict):
                    tot["in"] += int(u.get("input_tokens") or 0)
                    tot["cached"] += int(u.get("cached_input_tokens") or 0)
                    tot["out"] += int(u.get("output_tokens") or 0)
            if tot["in"] or tot["out"]:
                return f"{tot['in'] + tot['out']:,} tokens ({tot['cached']:,} cached input)"
    except Exception:
        pass
    return ""


def final_text(backend, stdout, out_file_text):
    if backend == "codex":
        return out_file_text
    try:
        return json.loads(stdout).get("result") or ""
    except ValueError:
        return stdout


def claude_event_steps(line):
    """Translate one Claude stream-json line to zero or more transcript steps."""
    try: e = json.loads(line)
    except (ValueError, TypeError): return []
    out = []
    if e.get("type") == "assistant":
        for c in (e.get("message") or {}).get("content", []):
            if c.get("type") == "text" and c.get("text"):
                out.append({"kind": "text", "text": c["text"]})
            elif c.get("type") == "tool_use":
                out.append({"kind": "tool", "title": str(c.get("name") or "tool")[:120], "body": json.dumps(c.get("input", {}), ensure_ascii=False)[:2000], "ok": True})
    elif e.get("type") == "user":
        for c in (e.get("message") or {}).get("content", []):
            if c.get("type") == "tool_result":
                out.append({"kind": "tool", "title": str(c.get("tool_use_id") or "tool result")[:120], "body": str(c.get("content", ""))[:2000], "ok": not c.get("is_error", False)})
    return out


def codex_event_steps(line):
    """Translate one Codex --json line to transcript steps."""
    try: e = json.loads(line)
    except (ValueError, TypeError): return []
    typ = e.get("type", ""); item = e.get("item") or e
    if typ == "item.completed" or typ.endswith("completed"):
        kind = item.get("type", "")
        if kind == "agent_message":
            return [{"kind": "text", "text": item.get("text", "")} ] if item.get("text") else []
        if kind in ("command_execution", "file_change", "mcp_tool_call", "web_search", "tool_call"):
            title = item.get("command") or item.get("title") or item.get("name") or kind
            body = item.get("aggregated_output") or item.get("output") or item.get("diff") or item.get("arguments") or ""
            return [{"kind": "tool", "title": str(title)[:120], "body": str(body)[:2000], "ok": item.get("status") not in ("failed", "error")}]
    if typ == "agent_message" and e.get("text"):
        return [{"kind": "text", "text": e["text"]}]
    return []


def trim_transcript(transcript, limit=40000):
    """Keep the transcript JSON under limit bytes, dropping middle steps then shortening bodies/text."""
    t = dict(transcript); steps = list(t.get("steps", [])); t["steps"] = steps
    def encoded(): return json.dumps(t, ensure_ascii=False, separators=(",", ":")).encode()
    while len(encoded()) > limit and len(t["steps"]) > 2:
        t["steps"].pop(len(t["steps"]) // 2)
    while len(encoded()) > limit and t["steps"]:
        step = max(t["steps"], key=lambda s: len(s.get("text", s.get("body", ""))))
        k = "text" if step.get("kind") == "text" else "body"
        v = step.get(k, "")
        if not v: break
        step[k] = v[:max(0, len(v) - max(100, (len(encoded()) - limit) // 2))]
    return t


def ping_markdown(spec, h, ok, error, review, usage, log):
    who = f"{spec['label_model']} ({spec['backend']})"
    lines = [h["summary"] if ok else f"The worker failed: {error or 'unknown error'}." + (f"\n\n{h['summary']}" if h["summary"] else "")]
    for key, head in (("changedFiles", "Changed files"), ("checks", "Checks run"), ("unresolved", "Unresolved")):
        if h[key]:
            lines.append(f"### {head}\n" + "\n".join(f"- {x}" for x in h[key]))
    meta = [f"Worker: {who}", f"task: {spec['label']}"]
    if usage:
        meta.append(usage)
    meta.append(f"log: {log}")
    lines.append("### For the main agent\n" + ("Review needed: read the changed files and checks before relying on this; fix, finish, or delegate a follow-up."
                                               if review else "The worker reports this done and verified; no review needed unless the owner asks.")
                 + "\n\n" + " · ".join(meta))
    return "\n\n".join(lines)


# ---------- side effects ----------

def post_inbox(spec, title, body, card):
    token = TOKEN_FILE.read_text().strip()
    payload = {"job": "delegate", "title": title, "body": body[-6000:]}
    if card is not None: payload["card"] = card
    if spec.get("chat"):
        payload["chat"] = spec["chat"]
    req = urllib.request.Request(INBOX, data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    urllib.request.urlopen(req, timeout=30).read()


def codex_slugs():
    try:
        d = json.loads((HOME / ".codex/models_cache.json").read_text())
        return [m.get("slug") or m.get("id") for m in d.get("models", []) if m.get("slug") or m.get("id")]
    except Exception:
        return []


def run_job(spec_path):
    spec = json.loads(Path(spec_path).read_text())
    d = Path(spec_path).parent
    out_file, log = d / "final.txt", d / "worker.log"
    argv = argv_for(spec, str(out_file))
    started = time.time()
    transcript = {"id": spec["id"], "worker": spec["label_model"], "backend": spec["backend"], "label": spec["label"],
                  "status": "running", "startedAt": int(started * 1000), "updatedAt": int(started * 1000), "steps": []}
    transcript_path = d / "transcript.json"
    last_write = 0.0
    def save(force=False):
        nonlocal last_write
        now = time.time()
        if not force and now - last_write < 1: return
        transcript["updatedAt"] = int(now * 1000)
        tmp = transcript_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(transcript, ensure_ascii=False), encoding="utf8")
        os.replace(tmp, transcript_path); last_write = now
    save(True)
    stdout_lines, stderr_file = [], d / "stderr.log"
    result_obj = {}
    try:
        with stderr_file.open("w") as errf:
            proc = subprocess.Popen(argv, cwd=spec["cwd"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errf, text=True, bufsize=1)
            assert proc.stdin and proc.stdout
            proc.stdin.write(prompt_for(spec)); proc.stdin.close()
            parser = claude_event_steps if spec["backend"] == "claude" else codex_event_steps
            lines = queue.Queue()
            def read_stdout():
                try:
                    for item in proc.stdout: lines.put(item)
                finally: lines.put(None)
            threading.Thread(target=read_stdout, daemon=True).start()
            deadline = time.monotonic() + TIMEOUT_S
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    proc.kill(); proc.wait(); raise subprocess.TimeoutExpired(argv, TIMEOUT_S)
                try: line = lines.get(timeout=remaining)
                except queue.Empty:
                    proc.kill(); proc.wait(); raise subprocess.TimeoutExpired(argv, TIMEOUT_S)
                if line is None: break
                stdout_lines.append(line)
                try: e = json.loads(line)
                except ValueError: e = {}
                if spec["backend"] == "claude" and e.get("type") == "result": result_obj.update(e)
                for step in parser(line):
                    if step.get("text") or step.get("body"):
                        transcript["steps"].append(step); transcript["steps"] = transcript["steps"][-200:]; save()
            rc = proc.wait(timeout=TIMEOUT_S)
        stdout = "".join(stdout_lines)
        stderr = stderr_file.read_text(errors="replace")
        log.write_text(stdout[-200000:] + "\n--- stderr ---\n" + stderr[-50000:])
        text = (out_file.read_text(errors="replace") if out_file.exists() else "") if spec["backend"] == "codex" else (result_obj.get("result") or "")
        ok = rc == 0 and bool(text.strip())
        err = "" if ok else ((stderr.strip().splitlines() or [f"exit {rc}, no output"])[-1][:300])
        usage = usage_from(spec["backend"], stdout)
        if spec["backend"] == "claude" and result_obj:
            u = result_obj.get("usage") or {}; toks = sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"))
            usage = f"{toks:,} tokens" if toks else ""
    except subprocess.TimeoutExpired:
        text, ok, err, usage = "", False, f"stopped after {TIMEOUT_S // 60} min", ""
    except FileNotFoundError as e:
        text, ok, err, usage = "", False, f"worker CLI not found: {e.filename}", ""
    transcript["status"] = "done" if ok else "failed"
    save(True)
    h = parse_handoff(text)
    review = needs_review(spec["review"], h, ok)
    mins = max(1, round((time.time() - started) / 60))
    usage = ", ".join(x for x in (usage, f"{mins} min") if x)
    body = ping_markdown(spec, h, ok, err, review, usage, str(log))
    title = f"{spec['label_model']} {'finished' if ok else 'failed'}: {spec['label']}"
    card = {"type": "notice" if ok else "alert", "title": f"Delegate · {spec['label_model']}",
            "icon": "check" if ok and not review else ("alert" if not ok else "info"),
            "accent": "sage" if ok and not review else ("clay" if not ok else "slate")}
    try:
        post_inbox(spec, title, body, card)
    except Exception as e:
        log.open("a").write(f"\ninbox post failed: {e}\n")
        return 1
    # Scratch goes; the log stays for the main agent (pruned after 7 days).
    for f in (Path(spec_path), out_file):
        f.unlink(missing_ok=True)
    return 0


def prune():
    cutoff = time.time() - 7 * 86400
    for d in STATE.glob("dlg-*"):
        try:
            if d.stat().st_mtime < cutoff:
                for f in d.iterdir():
                    f.unlink()
                d.rmdir()
        except OSError:
            pass


def main(argv=None):
    if argv is None:
        argv = sys.argv[1:]
    if argv[:1] == ["_run"]:
        return run_job(argv[1])
    p = argparse.ArgumentParser(description="Delegate a bounded task to a cheap worker model.")
    p.add_argument("task")
    p.add_argument("--context", default="", help="short brief from you (what the worker must know)")
    p.add_argument("--context-file", default="")
    p.add_argument("--files", default="", help="comma-separated relevant paths")
    p.add_argument("--backend", default="", choices=["", "codex", "claude"], help="default: your own backend")
    p.add_argument("--model", default="cheapest", help="cheapest (default), or a model name/fragment")
    p.add_argument("--review", default="auto", choices=["auto", "always", "never"])
    p.add_argument("--label", default="")
    p.add_argument("--chat", default="", help="app chat id for the result (Claude chats know theirs)")
    p.add_argument("--cwd", default=os.getcwd())
    p.add_argument("--wait", action="store_true", help="run in the foreground and print the hand-off too")
    a = p.parse_args(argv)
    mine, chat = own_backend(os.environ)
    backend = a.backend or mine or "codex"
    if backend == "codex":
        model = pick_codex_model(codex_slugs(), a.model)
        if model is None and a.model not in ("cheap", "cheapest"):
            print(f"no codex model matching {a.model!r}; known: {', '.join(codex_slugs()) or 'none cached'}", file=sys.stderr)
            return 1
        model = model or ""
    else:
        model = "haiku" if a.model in ("cheap", "cheapest") else a.model
    context = a.context
    if a.context_file:
        context = (context + "\n\n" + Path(a.context_file).read_text()).strip()
    task = a.task.strip()
    if not task:
        print("task is empty", file=sys.stderr)
        return 1
    jid = f"dlg-{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid() % 10000:04d}"
    d = STATE / jid
    d.mkdir(parents=True, mode=0o700)
    prune()
    spec = {"id": jid, "task": task[:8000], "context": context[:12000], "cwd": os.path.abspath(a.cwd),
            "files": [f.strip() for f in a.files.split(",") if f.strip()][:30], "backend": backend, "model": model,
            "label_model": model or f"{backend} default", "review": a.review, "chat": a.chat or chat,
            "label": (a.label or task.splitlines()[0])[:70]}
    spec_path = d / "spec.json"
    spec_path.write_text(json.dumps(spec))
    os.chmod(spec_path, 0o600)
    try:
        post_inbox(spec, "Worker started", f"[{spec['label_model']} · {spec['label']}](terminus://worker?id={jid})", None)
    except Exception as e:
        print(f"could not announce worker in inbox: {e}", file=sys.stderr)
        return 1
    if a.wait:
        rc = run_job(str(spec_path))
        print(f"{jid} finished (rc {rc}); hand-off posted to the chat. Log: {d / 'worker.log'}")
        return rc
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "_run", str(spec_path)], cwd=spec["cwd"],
                     stdin=subprocess.DEVNULL, stdout=open(d / "runner.log", "a"), stderr=subprocess.STDOUT, start_new_session=True)
    where = f"chat {spec['chat']}" if spec["chat"] else "the delegate inbox thread (pass --chat to target this chat)"
    print(f"delegated {jid} to {spec['label_model']} ({backend}), review {a.review}; the hand-off lands in {where}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
