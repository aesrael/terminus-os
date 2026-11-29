---
name: delegate
description: Delegate a bounded coding or research task to a short-lived cheaper model and receive its concise handoff in Terminus.
---

# Delegate work

`skills/delegate/delegate.py` hands one bounded task to a cheap, disposable worker (Codex → Luna, Claude → Haiku) that runs in the background. It posts a live worker card at launch, streams the transcript while running, then freezes the transcript into the card when finished. The read-only transcript is served at `/api/delegate/<id>`. When it finishes, its structured hand-off also lands in **this chat** as a message. Then you, the main agent, decide: accept, review/fix, or delegate a follow-up. The worker session is ephemeral (`codex exec --ephemeral`, `claude -p --no-session-persistence`).

## When it pays

Delegate work that is **token-heavy but easy to judge**: reading many files, a mechanical edit across files, a migration, running and fixing a test loop, an investigation that ends in a short answer. The saving is the worker's reading and tool loops at cheap-model prices, minus your review.

Don't delegate:

- tiny edits: each worker pays a fixed start-up cost of about 30–80k mostly-cached tokens;
- work that needs the owner's answer now;
- judgement-heavy design, where you would redo it anyway;
- anything where reviewing costs as much as doing.

Honour a named backend or model ("use Luna as executor", "have Haiku look into it"). Otherwise the default is the cheapest model on your own backend.

## Launch

Write a brief: what to do, acceptance criteria, which checks are proportionate. Use `--context-file` for anything longer than a line, so shell quoting can't mangle it. Give only what the worker needs, never the transcript.

```sh
brief="$(mktemp /tmp/delegate-brief.XXXXXX)"
printf '%s\n' '…what the worker must know: constraints, decisions, acceptance…' > "$brief"
python3 skills/delegate/delegate.py "Rename X to Y across server/src and fix the tests" \
  --context-file "$brief" --files server/src/a.ts,server/src/b.ts --label "rename X" [--backend codex|claude] [--model luna|haiku|<id>] [--review auto|always|never]
rm -f "$brief"
```

- It returns at once and prints the job id. Keep working; don't poll.
- `--wait` runs it in the foreground: use it when the next step depends on the result inside this turn.
- Claude chats target themselves automatically (`TERMINUS_AGENTBOOK`). From Codex, pass `--chat <id>`; otherwise the hand-off goes to the "delegate" inbox thread.
- One worker per independent task. Split independent tasks rather than giving one worker a list.

## The hand-off

The message reads: summary, `### Changed files`, `### Checks run`, `### Unresolved`, then `### For the main agent` with "Review needed" or "no review needed", the worker, tokens, time and log path (`~/.config/terminus/delegate/<id>/worker.log`, kept 7 days).

- **Review needed**: the worker changed code, was unsure, left something open, failed, or `--review always` was set. Read the diff and the checks before telling the owner it's done. Fix it yourself if that's small; delegate a narrower follow-up if it isn't.
- **No review needed**: read-only or trivially verified work. Report it.
- The parent owns the final judgement. Workers never commit, push, restart services, message anyone or install software, and the brief says so.
