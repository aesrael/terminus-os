import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import * as api from "../lib/api.ts";
import { openStream } from "../lib/stream.ts";
import { chatMeta, pendingTurns, pins, randomId, rememberChat, saveChatMeta, savePending, togglePin } from "../lib/store.ts";
import { chatFiles, chipLabel, cleanQuote, speechChunks, dispatch, exportText, goalText, MAX_QUOTES, wireQuotes, type Quote } from "../lib/chat.ts";
import { AgentMark } from "./list/Controls.tsx";
import { Ask, Rows, Sheet } from "./Sheet.tsx";
import { ContextSheet, ContinueSheet, FilesSheet, ModelSheet, Ring } from "./ThreadSheets.tsx";
import { addTurn, adoptRunning, applyDone, applyEvent, applyMessage, applyWaiting, emptyThread, failTurn, fromHistory, heardOf, oneReply, openTurns, restorePending, stopOpen, stopTurn, withEarlier, type Heard, type HistoryRow, type Msg, type Thread as State } from "../lib/turns.ts";
import { forgetChats, loadChat, saveChat } from "../lib/saved.ts";
import { Composer } from "./Composer.tsx";
import { pageOf, PAGE_ROWS } from "../lib/page.ts";
import { PhoneThread } from "./PhoneThread.tsx";

/** Chats opened in this tab, shown at once on the next visit while their history is fetched again. */
const opened = new Map<string, State>();
const KEEP_OPENED = 20;
const RECONCILE_MS = 12_000;
/** A turn neither running nor settled this long after it was sent has no result to wait for. */
const GIVE_UP_MS = 90_000;

export function Thread(props: {
  chatId: string;
  backend: string;
  sessionID: string;
  title: string;
  info?: api.Backend;
  backends: api.Backend[];
  onBackend: (id: string) => void;
  onSession: (sessionID: string) => void;
  /** The list changed (renamed, pinned, forked, deleted). */
  onChanged: () => void;
  onNew: () => void;
}) {
  const { chatId, backend } = props;
  const isNew = useRef(!props.sessionID).current;
  const session = useRef(props.sessionID);
  const cacheKey = `${backend}/${chatId}`;
  const [thread, setThread] = useState<State | null>(() => (isNew ? restorePending(emptyThread(Date.now()), pendingTurns(chatId)) : opened.get(cacheKey) ?? null));
  const latest = useRef(thread);
  latest.current = thread;
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(true);
  const [models, setModels] = useState<api.Model[]>([]);
  const [model, setModel] = useState(() => chatMeta(chatId).model ?? "");
  const [attempt, setAttempt] = useState(0);
  const requests = useRef(new Map<string, api.ChatRequest>());
  const [sheet, setSheet] = useState<"" | "menu" | "rename" | "goal" | "goal-manage" | "model" | "context" | "files" | "continue">("");
  /** The reply whose ⋮ was tapped. */
  const [reply, setReply] = useState<string | null>(null);
  const replyKey = useRef("");
  const [reading, setReading] = useState<string | null>(null);
  const speaking = useRef<string | null>(null);
  // Leaving the chat stops the voice.
  useEffect(() => () => { if (speaking.current !== null) speechSynthesis.cancel(); }, []);
  const update = useCallback((fn: (t: State) => State) => setThread((t) => (t ? fn(t) : t)), []);
  /** Rows drawn, rows asked of the server, and whether it holds older ones still. */
  const [shown, setShown] = useState(PAGE_ROWS);
  const limit = useRef(api.HISTORY_ROWS);
  const [more, setMore] = useState(false);
  const growing = useRef(false);
  /** Messages the stream announced, put back whenever the history is read again. */
  const heard = useRef(new Map<string, Heard>());
  const rowsToThread = (rows: HistoryRow[], at: number) => fromHistory(backend === "claude" ? rows : oneReply(rows), at);

  useEffect(() => {
    if (isNew) return;
    let gone = false;
    setLoadError("");
    const at = Date.now();
    const read = (rows: HistoryRow[]) => [...heard.current.values()].reduce(applyMessage, restorePending(rowsToThread(rows, at), pendingTurns(chatId)));
    void (async () => {
      // The copy this browser kept shows at once; the server then says whether it is still current.
      const saved = await loadChat(cacheKey);
      if (gone) return;
      if (saved?.rows) {
        setThread((cur) => cur ?? read(saved.rows!));
        setMore(!!saved.more);
      }
      try {
        const [res, now] = await Promise.all([
          api.history(backend, session.current, saved?.rows ? saved.etag : undefined, limit.current),
          // A reply may be running right now (sent from the phone, say): show it running, not finished.
          api.sync(backend, chatId, session.current).catch(() => null),
        ]);
        if (gone) return;
        if (res.rows) {
          setMore(!!res.more);
          // Only the usual first fetch is kept: that is what the next visit asks about.
          if (limit.current === api.HISTORY_ROWS) void saveChat(cacheKey, { rows: res.rows, etag: res.etag, more: !!res.more });
        }
        const running = now?.running?.find((id) => !now.waiting?.includes(id)) ?? "";
        setThread(adoptRunning(read(res.rows ?? saved?.rows ?? []), running, at));
      } catch (e) {
        if (gone) return;
        setLoadError((e as Error).message);
        if (saved?.rows) setNotice(`Showing the saved copy: ${(e as Error).message}`);
      }
    })();
    return () => { gone = true; };
  }, [attempt]);

  // Scheduled deliveries filed into this chat (the phone stores them as rows; history doesn't hold them).
  const [deliveries, setDeliveries] = useState<api.InboxEntry[]>([]);
  useEffect(() => {
    let gone = false;
    api.inbox().then((entries) => { if (!gone) setDeliveries(entries.filter((e) => e.chat === chatId)); }, () => {});
    return () => { gone = true; };
  }, [attempt]);

  useEffect(() => {
    api.models(backend).then(setModels, () => setModels([]));
  }, [backend]);

  const [effort, setEffort] = useState(() => chatMeta(chatId).effort ?? "");
  const [fallback, setFallback] = useState("");
  useEffect(() => {
    const read = () => void api.defaults().then((d) => setFallback(d.defaultModels?.[backend] ?? ""), () => setFallback(""));
    read();
    addEventListener("terminus-defaults", read);
    return () => removeEventListener("terminus-defaults", read);
  }, [backend]);

  const [commands, setCommands] = useState<api.Command[]>([]);
  const commandsAt = useRef({ backend: "", at: 0 });
  /** Fetched when a "/" is typed, and again after five minutes, so new skills show up. */
  const loadCommands = () => {
    const seen = commandsAt.current;
    if (seen.backend === backend && Date.now() - seen.at < 300_000) return;
    commandsAt.current = { backend, at: Date.now() };
    setCommands([]);
    api.commands(backend).then(setCommands, () => { commandsAt.current.at = 0; });
  };
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const quote = (raw: string) => {
    const excerpt = cleanQuote(raw);
    if (!excerpt) return;
    setQuotes((cur) => (cur.some((q) => q.excerpt === excerpt) ? cur : cur.length < MAX_QUOTES ? [...cur, { excerpt, comment: "" }] : cur));
  };

  const ready = thread !== null;
  useEffect(() => {
    if (!ready) return;
    return openStream(
      () => ({ chatId, backend, sessionID: session.current, since: latest.current?.since ?? Date.now() }),
      (event, data) => {
        if (event === "message") {
          const message = heardOf(data);
          if (message) heard.current.set(message.turnId, message);
          else try { heard.current.delete((JSON.parse(data) as { turnId: string }).turnId); } catch { /* nothing to forget */ }
        }
        update((t) => applyEvent(t, event, data, Date.now()));
      },
      setOnline,
    );
  }, [ready]);

  // Remember open turns across reloads.
  useEffect(() => {
    if (!thread) return;
    opened.delete(cacheKey);
    opened.set(cacheKey, thread);
    if (opened.size > KEEP_OPENED) opened.delete(opened.keys().next().value!);
    savePending(chatId, openTurns(thread).filter((m) => !m.foreign).map((m) => {
      const sent = thread.msgs.find((u) => u.role === "user" && u.turnId === m.turnId);
      return { turnId: m.turnId!, text: sent?.text ?? requests.current.get(m.turnId!)?.text ?? "", files: sent?.files ?? [], at: m.ts };
    }).filter((p) => p.text));
  }, [thread]);

  // The stream can miss a `done` (sleeping tab, dropped link): ask the server what became of open turns.
  const busy = !!thread && openTurns(thread).length > 0;
  useEffect(() => {
    if (!busy) return;
    let gone = false;
    const check = async () => {
      try {
        const s = await api.sync(backend, chatId, session.current);
        if (gone) return;
        update((t) => applyWaiting(t, s.waiting ?? []));
        for (const m of openTurns(latest.current!)) {
          const id = m.turnId!;
          const old = Date.now() - m.ts > GIVE_UP_MS;
          const closed = s.settled?.includes(id) || s.lost?.includes(id);
          if (!closed && (s.running?.includes(id) || s.waiting?.includes(id) || !old)) continue;
          const r = await api.turn(backend, chatId, id);
          if (gone) return;
          if (r.status === "settled") update((t) => applyDone(t, { ...r, text: r.text ?? "", turnId: id }, Date.now()));
          else if (r.status === "unknown" && old) update((t) => failTurn(t, id, "No result came back. It may have run, so check before sending it again."));
        }
      } catch {
        /* no news; try again next tick */
      }
    };
    const timer = setInterval(() => void check(), RECONCILE_MS);
    void check();
    return () => { gone = true; clearInterval(timer); };
  }, [busy]);

  // The ring and the goal move when a reply settles.
  const [usage, setUsage] = useState<api.ContextInfo | null>(null);
  const [goal, setGoal] = useState<api.Goal | null>(null);
  const [stale, setStale] = useState(0);
  useEffect(() => {
    let gone = false;
    api.context(chatId, model).then((c) => { if (!gone) setUsage(c); }, () => {});
    api.goal(chatId).then((g) => { if (!gone) setGoal(g); }, () => {});
    return () => { gone = true; };
  }, [busy, model, stale, attempt]);

  const post = async (req: api.ChatRequest) => {
    requests.current.set(req.turnId, req);
    setNotice("");
    try {
      const res = await api.chat({ ...req, sessionID: session.current || undefined });
      if (res.sessionID && res.sessionID !== session.current) {
        session.current = res.sessionID;
        rememberChat(backend, res.sessionID, chatId);
        props.onSession(res.sessionID);
      }
    } catch (e) {
      // An answer from the server is final. No answer at all leaves the turn open: it may have landed.
      if (e instanceof api.ApiError) update((t) => failTurn(t, req.turnId, e.message));
      else setNotice("The server didn't confirm the message. Checking for a reply.");
    }
  };

  const submit = (text: string, files: api.OutFile[], native?: string) => {
    const turnId = randomId();
    const shown = text || files.map((f) => f.name).join(", ");
    update((t) => addTurn(t, turnId, shown, files.map((f) => f.name), Date.now()));
    if (isNew && !chatMeta(chatId).title) saveChatMeta(chatId, { title: shown.replace(/[*_`#>]/g, "").slice(0, 60) });
    void post({ chatId, backend, turnId, text, title: isNew ? chatMeta(chatId).title : undefined, model: model || undefined, effort: effort || undefined, nativeCommandName: native, files: files.length ? files : undefined });
  };

  const local = (name: string, arg: string): boolean => {
    if (name === "/new") props.onNew();
    else if (name === "/search") dispatchEvent(new CustomEvent("terminus-search", { detail: arg }));
    else if (name === "/stop") stopAll();
    else if (name === "/context") setSheet("context");
    else if (name === "/compact") {
      if (!session.current) setNotice("Send a message first: there is nothing to compact yet.");
      else {
        setNotice("Compacting…");
        act(async () => { const r = await api.compact(backend, session.current, chatId); setNotice(r.message || "Context compacted."); setStale((n) => n + 1); });
      }
    } else { setNotice(`${name} needs something after it.`); return false; }
    return true;
  };

  /** From the composer: a command, or a message with any staged quotes. False keeps the draft. */
  const send = (text: string, files: api.OutFile[]): boolean => {
    if (quotes.length) {
      submit(wireQuotes(quotes, text), files);
      setQuotes([]);
      return true;
    }
    const what = dispatch(text, backend, commands);
    if (what.kind === "local") return local(what.name, what.arg);
    if (what.kind === "unknown") {
      setNotice(`Unknown command "${what.name}". Type / to see this chat's commands and skills.`);
      loadCommands();
      return false;
    }
    submit(what.text, files, what.native);
    return true;
  };

  const retry = (m: Msg) => {
    const sent = latest.current?.msgs.find((u) => u.role === "user" && u.turnId === m.turnId);
    const req = requests.current.get(m.turnId!) ?? (sent && !sent.files ? { chatId, backend, turnId: m.turnId!, text: sent.text, model: model || undefined } : null);
    if (!req) return setNotice("Attach the files again and send a new message.");
    update((t) => addTurn(t, req.turnId, req.text, [], Date.now()));
    void post(req);
  };

  /** "Show earlier": draws more of what is here, and fetches older rows when that runs short. */
  const earlier = async () => {
    if (growing.current || !latest.current) return;
    const held = pageOf(latest.current, deliveries, location.origin, Infinity).messages.length;
    if (held - shown >= PAGE_ROWS || !more) return setShown(shown + PAGE_ROWS);
    growing.current = true;
    setNotice("Loading earlier messages…");
    try {
      const next = limit.current + api.HISTORY_ROWS;
      const res = await api.history(backend, session.current, undefined, next);
      limit.current = next;
      setMore(!!res.more);
      setShown(shown + PAGE_ROWS);
      const longer = rowsToThread(res.rows ?? [], Date.now());
      const merged = latest.current && withEarlier(latest.current, longer, String(next));
      if (merged) update((t) => withEarlier(t, longer, String(next)) ?? t);
      else setAttempt((n) => n + 1);
      setNotice("");
    } catch (e) {
      setNotice(`Couldn't load earlier messages: ${(e as Error).message}`);
    } finally {
      growing.current = false;
    }
  };

  const act = (fn: () => Promise<unknown>) => void fn().catch((e: Error) => setNotice(e.message));
  const stopAll = () => act(async () => { await api.stop(backend, session.current, chatId); update(stopOpen); });
  const sendNow = (id: string) => act(async () => {
    if (!(await api.steer(backend, chatId, id)).steered) setNotice("This backend can't fold it into the running reply.");
  });
  const cancel = (id: string) => act(async () => {
    const r = await api.cancelQueued(backend, chatId, id);
    if (r.cancelled === false) setNotice("It has already started.");
    else update((t) => stopTurn(t, id));
  });

  const lastReply = () => [...(latest.current?.msgs ?? [])].reverse().find((m) => m.role === "assistant" && m.text)?.text ?? "";
  const title = props.title || "New chat";
  const open = (b: string, sid: string) => { location.hash = `#/c/${b}/${encodeURIComponent(sid)}`; };
  const need = (): boolean => {
    if (!session.current) { setNotice("Send a message first."); return false; }
    return true;
  };

  const rename = (name: string) => act(async () => {
    await api.renameSession(backend, session.current, chatId, name);
    saveChatMeta(chatId, { title: name });
    props.onChanged();
  });
  const remove = () => {
    if (!need() || !window.confirm(`Delete “${title}”? This can't be undone.`)) return;
    act(async () => { await api.deleteSession(backend, session.current, chatId); opened.delete(cacheKey); await forgetChats(cacheKey); location.hash = "#/"; props.onChanged(); });
  };
  const exportChat = () => {
    const text = exportText(title, props.info?.label ?? backend, model, latest.current?.msgs ?? [], Date.now());
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    link.download = `${title.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "chat"}.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };
  const fork = () => {
    if (!need()) return;
    act(async () => {
      const copy = `web-${randomId()}`;
      const { sessionID } = await api.fork(backend, session.current, copy);
      rememberChat(backend, sessionID, copy);
      saveChatMeta(copy, { title: `${title} (fork)`, model });
      await api.renameSession(backend, sessionID, copy, `${title} (fork)`).catch(() => undefined);
      props.onChanged();
      open(backend, sessionID);
    });
  };
  /** A new chat on each picked backend, seeded with this one's context. */
  const continueIn = (ids: string[]) => {
    setNotice("Setting up context…");
    act(async () => {
      let first: [string, string] | null = null;
      for (const target of ids) {
        const { packet } = await api.handoff({ backend, sessionID: session.current, chatId, title, model, targetBackend: target });
        const dest = `web-${randomId()}`;
        const name = `${title} · ${props.backends.find((b) => b.id === target)?.label ?? target}`.slice(0, 80);
        saveChatMeta(dest, { title: name });
        const r = await api.chat({ chatId: dest, backend: target, turnId: randomId(), text: packet, title: name });
        if (r.sessionID) { rememberChat(target, r.sessionID, dest); first ??= [target, r.sessionID]; }
      }
      props.onChanged();
      if (first) open(...first);
      else setNotice("Started. It will appear in the list.");
    });
  };

  /** Read aloud as the phone does: its speaker turns into a stop button, a second tap stops, another
   *  reply's speaker switches to that one. */
  const speak = (text: string, key: string) => {
    const stop = speaking.current === key;
    speechSynthesis.cancel();
    const chunks = stop ? [] : speechChunks(text);
    const now = chunks.length ? key : null;
    speaking.current = now;
    setReading(now);
    chunks.forEach((chunk, i) => {
      const part = new SpeechSynthesisUtterance(chunk);
      const over = () => { if (speaking.current === key && i === chunks.length - 1) { speaking.current = null; setReading(null); } };
      part.onend = over;
      part.onerror = over;
      speechSynthesis.speak(part);
    });
  };

  /** A terminus:// link tapped in the thread: do here what the app would do, or say it needs the phone. */
  const onLink = (url: URL, replyText: string, key: string) => {
    const turn = url.searchParams.get("turn") ?? "";
    const row = latest.current?.msgs.find((m) => m.role === "assistant" && m.turnId === turn);
    switch (url.host) {
      case "more": return void earlier();
      case "retry": return row && retry(row);
      case "sendnow": return sendNow(turn);
      case "discardqueued": return cancel(turn);
      case "prompt": { const text = url.searchParams.get("text"); return text ? submit(text, []) : undefined; }
      case "reply": {
        const what = url.searchParams.get("do");
        if (what === "speak") return speak(replyText, key);
        if (what === "more") { replyKey.current = key; return setReply(replyText); }
        return copyText(replyText);
      }
      case "copy-step": {
        const step = row?.steps?.[Number(url.searchParams.get("i"))];
        return step && copyText(`${step.label}\n${step.detail}`.trim());
      }
      case "chat": return setNotice("Open that chat from the list.");
      default: return setNotice("That action works in the phone app.");
    }
  };

  const files = chatFiles(thread?.msgs ?? []);
  const pinned = pins().includes(chatId);
  const close = () => setSheet("");
  const canPickBackend = isNew && !thread?.msgs.length;

  return (
    <section class="thread">
      <header class="thread-head">
        <a class="back" href="#/" aria-label="Back to chats">‹</a>
        <h1>{title}</h1>
        {!online && ready && <span class="offline">reconnecting</span>}
        <button type="button" class="model-chip" aria-label="Model" onClick={() => setSheet("model")}>
          <AgentMark id={backend} /><span>{chipLabel(model, usage?.model ?? "", fallback)}</span>
        </button>
        {props.info?.capabilities?.usage !== false && ready && !canPickBackend && <Ring info={usage} onClick={() => setSheet("context")} />}
        {files.length > 0 && <button type="button" class="head-btn" aria-label="Chat attachments" title="Attachments" onClick={() => setSheet("files")}>📎</button>}
        <button type="button" class="thread-menu" aria-label="Conversation options" onClick={() => setSheet("menu")}>⋮</button>
      </header>
      {goal && goal.status !== "complete" && (
        <div class="goal-strip">
          <button type="button" onClick={() => setSheet("goal-manage")}>{goalText(goal)}</button>
          <button type="button" aria-label="Clear goal" onClick={() => act(async () => { await api.goalControl(chatId, "remove"); setGoal(null); })}>✕</button>
        </div>
      )}
      {loadError && !thread ? <div class="empty grow">Couldn't load this chat: {loadError} <button type="button" onClick={() => setAttempt(attempt + 1)}>Retry</button></div>
        : <PhoneThread page={thread && pageOf(thread, deliveries, location.origin, shown, more)} cacheKey={isNew ? undefined : cacheKey} chatId={chatId} model={model || backend} onLink={onLink} reading={reading} onQuote={quote} />}
      {notice && <button type="button" class="notice" onClick={() => setNotice("")}>{notice} ✕</button>}
      <Composer
        chatId={chatId} busy={busy} canAttach={props.info?.capabilities?.attachments !== false}
        commands={commands} commandsFor={props.info?.label ?? backend} onSlash={loadCommands}
        quotes={quotes} onQuotes={setQuotes}
        goal={goal ? goalText(goal) : ""} onGoal={() => setSheet("goal")}
        onSend={send} onStop={stopAll}
      />
      {sheet === "menu" && (
        <Sheet title={title} onClose={close}>
          <Rows onClose={close} rows={[
            { label: "Rename", sub: title.slice(0, 60), action: () => { if (need()) setSheet("rename"); } },
            { label: pinned ? "Unpin" : "Pin", sub: "keep at top", checked: pinned, action: () => { togglePin(chatId); props.onChanged(); } },
            { label: "Export chat", sub: "save as a text file", action: exportChat },
            ...(props.info?.capabilities?.fork === false ? [] : [{ label: "Fork", sub: "copy history to a new chat", action: fork }]),
            { label: "Continue in…", sub: "carry this chat's context to Codex, Claude, OpenCode…", action: () => { if (!need()) return; if (busy) setNotice("Wait for the current reply to finish, then continue."); else setSheet("continue"); } },
            { label: "Set goal", sub: goal ? goalText(goal) : "loop until done", action: () => setSheet("goal") },
            { label: "Reload", sub: "fetch this chat again", action: () => setAttempt(attempt + 1) },
            { label: "Delete", danger: true, action: remove },
          ]} />
        </Sheet>
      )}
      {sheet === "rename" && <Sheet title="Rename chat" onClose={close}><Ask initial={title} placeholder="Chat name" button="Save" onSubmit={(t) => { close(); rename(t); }} /></Sheet>}
      {sheet === "goal" && (
        <Sheet title="Set goal" onClose={close}>
          <Ask initial={goal?.objective ?? ""} placeholder="What should be true when this is done?" button="Set" toggle="Loop until done"
            onSubmit={(t, loop) => { close(); act(async () => setGoal((await api.goalArm(chatId, t, loop)).goal)); }} />
        </Sheet>
      )}
      {sheet === "goal-manage" && goal && (
        <Sheet title={goalText(goal)} onClose={close}>
          <Rows onClose={close} rows={[
            goal.status === "active"
              ? { label: "Pause", action: () => act(async () => setGoal((await api.goalControl(chatId, "pause")).goal ?? null)) }
              : { label: "Resume", action: () => act(async () => setGoal((await api.goalControl(chatId, "resume")).goal ?? null)) },
            { label: "Change goal", action: () => setSheet("goal") },
            { label: "Clear goal", danger: true, action: () => act(async () => { await api.goalControl(chatId, "remove"); setGoal(null); }) },
          ]} />
        </Sheet>
      )}
      {sheet === "model" && (
        <ModelSheet
          models={models} picked={model} lastRan={usage?.model ?? ""} fallback={fallback} effort={props.info?.capabilities?.effort ? effort : null} onClose={close}
          backend={backend} backends={canPickBackend ? props.backends.filter((b) => b.available && b.authenticated) : null} onBackend={(id) => { saveChatMeta(chatId, { model: "", effort: "" }); props.onBackend(id); }}
          onPick={(m) => { setModel(m); saveChatMeta(chatId, { model: m }); }}
          onEffort={(e) => { setEffort(e); saveChatMeta(chatId, { effort: e }); }}
        />
      )}
      {sheet === "context" && <ContextSheet chatId={chatId} model={model} onClose={close} />}
      {sheet === "files" && <FilesSheet files={files} onClose={close} />}
      {sheet === "continue" && <ContinueSheet backends={props.backends.filter((b) => b.available && b.authenticated)} onGo={continueIn} onClose={close} />}
      {reply !== null && (
        <Sheet title="Reply" onClose={() => setReply(null)}>
          <Rows onClose={() => setReply(null)} rows={[
            { label: "Copy", sub: "copy reply text", action: () => copyText(reply) },
            { label: "Read aloud", sub: "speak this reply", action: () => speak(reply, replyKey.current) },
            { label: "Quote", sub: "reply with this quoted", action: () => quote(reply) },
          ]} />
        </Sheet>
      )}
    </section>
  );
}

const copyText = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => undefined); };
