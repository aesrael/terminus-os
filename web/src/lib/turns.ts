/** One thread's state and every rule that changes it. Pure, so the stream cases are pinned by tests
 *  (test/turns.test.ts). The rules follow the Android app's stream handling (MainStream.kt, CHAT_MIRROR.md):
 *  `done` is the only thing that settles a turn, deltas are never guessed into the wrong turn, a replayed or
 *  duplicate `done` changes nothing, and two turns answered by one message show the text once. */

export interface Step { kind: string; label: string; detail: string; at: number }
export type TurnState = "live" | "waiting" | "done" | "error" | "stopped";

export interface Msg {
  key: string;
  role: "user" | "assistant" | "tool" | "compact" | "error";
  text: string;
  ts: number;
  turnId?: string;
  /** Set on the assistant row of a turn sent or seen by this page. History rows have none. */
  state?: TurnState;
  error?: string;
  messageID?: string;
  /** This turn was answered by the same message as an earlier one. */
  merged?: boolean;
  files?: string[];
  /** Gallery paths of a sent message's files, from history. */
  attachments?: string[];
  steps?: Step[];
  /** This page gave up on the turn (send failed, or no result found); a late `done` still wins. */
  local?: boolean;
  /** Sent by another client: the stream told this page of it. */
  foreign?: boolean;
}

export interface Thread {
  msgs: Msg[];
  /** Live tool/thinking rows of the running reply (step events carry no turnId). */
  steps: Step[];
  status: string;
  /** Newest settle time applied: the stream's `since` replay floor. */
  since: number;
}

export interface HistoryRow { role: string; text: string; ts: number; steps?: Step[]; files?: string[] }
export interface Done { text: string; turnId: string; at?: number; messageID?: string; error?: string; code?: string }

const STEP_CAP = 40;

const STAMP = /(?:^|\n\n)\[\d{2} [A-Za-z]{3,4},? \d{2}:\d{2}\] /;

const SEED = /^(Today is |-{5,}\n# System prompt:|You are chatting inside Terminus)/;

/** What the person typed. The server stores each message with a send-time stamp, and the first one of an
 *  OpenCode session with the instruction seed in front of it. */
export function typedText(stored: string): string {
  const m = STAMP.exec(stored);
  return m && (m.index === 0 || SEED.test(stored)) ? stored.slice(m.index + m[0].length) : stored;
}

/** Codex and OpenCode history has one row per thing said. The phone shows one reply per message, with what
 *  led up to it as steps. (Claude's history arrives that way: claude-thread.ts.) */
export function oneReply(rows: HistoryRow[]): HistoryRow[] {
  return rows.reduce<HistoryRow[]>((out, r) => {
    const last = out.at(-1);
    if (r.role !== "assistant" || last?.role !== "assistant") return [...out, r];
    const said = last.text ? [{ kind: "reasoning", label: last.text.split("\n")[0].slice(0, 160), detail: last.text, at: last.ts }] : [];
    const steps = [...(last.steps ?? []), ...said, ...(r.steps ?? [])].slice(-STEP_CAP);
    return [...out.slice(0, -1), { ...r, text: r.text || last.text, ...(steps.length ? { steps } : {}) }];
  }, []);
}

export function fromHistory(rows: HistoryRow[], loadedAt: number): Thread {
  const msgs = rows.map((r, i): Msg => {
    const role = r.role === "user" || r.role === "tool" || r.role === "compact" || r.role === "error" ? r.role : "assistant";
    return {
      key: `h${i}`, role, text: role === "user" ? typedText(r.text) : r.text, ts: r.ts,
      ...(r.steps?.length ? { steps: r.steps } : {}), ...(role === "user" && r.files?.length ? { attachments: r.files } : {}),
    };
  });
  return { msgs, steps: [], status: "", since: loadedAt };
}

export const emptyThread = (now: number): Thread => fromHistory([], now);

const isOpen = (m: Msg): boolean => m.role === "assistant" && (m.state === "live" || m.state === "waiting");

/** Turns sent and not yet settled, oldest first. */
export const openTurns = (t: Thread): Msg[] => t.msgs.filter(isOpen);

export function addTurn(t: Thread, turnId: string, text: string, files: string[], now: number): Thread {
  if (t.msgs.some((m) => m.turnId === turnId)) {
    // A retry of the same turn: put its placeholder back to work, never add a second copy.
    return patchTurn(t, turnId, (m) => ({ ...m, state: "live", error: undefined, local: undefined }));
  }
  const user: Msg = { key: `u-${turnId}`, role: "user", text, ts: now, turnId, ...(files.length ? { files } : {}) };
  const reply: Msg = { key: `a-${turnId}`, role: "assistant", text: "", ts: now, turnId, state: "live" };
  return { ...t, msgs: [...t.msgs, user, reply], steps: openTurns(t).length ? t.steps : [] };
}

function patchTurn(t: Thread, turnId: string, fn: (m: Msg) => Msg): Thread {
  return { ...t, msgs: t.msgs.map((m) => (m.role === "assistant" && m.turnId === turnId ? fn(m) : m)) };
}

export function applyDelta(t: Thread, delta: string, turnId: string): Thread {
  const open = openTurns(t);
  const target = turnId ? open.find((m) => m.turnId === turnId) : open.length === 1 ? open[0] : undefined;
  if (!target || !delta) return t;
  return { ...patchTurn(t, target.turnId!, (m) => ({ ...m, state: "live", text: m.text + delta })), status: "" };
}

export function applyStep(t: Thread, step: Step): Thread {
  if (!openTurns(t).length) {
    return step.kind === "tool" || step.kind === "error" ? t : { ...t, status: "" };
  }
  return { ...t, steps: [...t.steps, step].slice(-STEP_CAP), status: "" };
}

export function applyDone(t: Thread, d: Done, now: number): Thread {
  const since = Math.max(t.since, d.at ?? 0);
  const twin = d.messageID
    ? t.msgs.find((m) => m.role === "assistant" && m.messageID === d.messageID && m.turnId !== d.turnId)
    : undefined;
  const own = t.msgs.find((m) => m.role === "assistant" && m.turnId === d.turnId);

  if (own) {
    if (!isOpen(own) && !own.local) return { ...t, since };
    const settled = patchTurn(t, d.turnId, (m) => ({
      ...m,
      state: d.error ? "error" : "done",
      local: undefined,
      error: d.error || undefined,
      text: twin ? "" : d.text || m.text,
      merged: !!twin,
      messageID: d.messageID,
      ts: d.at || now,
      steps: t.steps.length ? t.steps : undefined,
    }));
    return { ...settled, since, steps: [], status: "" };
  }

  // A reply with no placeholder here: sent from another device, or written by a finished background job.
  const known = !d.text || twin || t.msgs.some((m) => m.role === "assistant" && m.text.trim() === d.text.trim());
  if (known) return { ...t, since };
  const row: Msg = { key: `d-${d.turnId}-${d.at ?? now}`, role: "assistant", text: d.text, ts: d.at || now, turnId: d.turnId, state: "done", messageID: d.messageID };
  return { ...t, since, msgs: [...t.msgs, row] };
}

export function failTurn(t: Thread, turnId: string, error: string): Thread {
  // Another client's turn with no result is that client's to report: only the placeholder goes.
  const theirs = (m: Msg) => m.turnId === turnId && !!m.foreign && isOpen(m);
  if (t.msgs.some(theirs)) return { ...t, msgs: t.msgs.filter((m) => !theirs(m)) };
  return patchTurn(t, turnId, (m) => (isOpen(m) ? { ...m, state: "error", error, local: true } : m));
}

/** After a reload: put back the turns that were still waiting for a reply. One the history already answers is
 *  dropped; one whose message is in the history without a reply gets only its placeholder. */
export function restorePending(t: Thread, pending: { turnId: string; text: string; files: string[]; at: number }[]): Thread {
  let out = t;
  for (const p of pending) {
    let at = -1;
    out.msgs.forEach((m, i) => {
      if (m.role === "user" && !m.turnId && m.text.includes(p.text) && (!m.ts || m.ts >= p.at - 120_000)) at = i;
    });
    if (at >= 0 && out.msgs.slice(at + 1).some((m) => m.role === "assistant" && !m.turnId)) continue;
    const next = addTurn(out, p.turnId, p.text, p.files, p.at);
    if (at >= 0) {
      // The message is already there: its placeholder goes directly under it, not at the end.
      const reply = next.msgs[next.msgs.length - 1];
      const msgs = [...out.msgs];
      msgs.splice(at + 1, 0, reply);
      out = { ...next, msgs };
    } else out = next;
    out = { ...out, since: Math.min(out.since, p.at) };
  }
  return out;
}

/** A message as the chat's stream announces it, whichever client sent it (server sent-turns.ts). */
export interface Heard { turnId: string; text: string; files: string[]; at: number }

/** Adds a message this page doesn't have, with a placeholder for the reply still to come. One the history
 *  already shows answered is left alone. */
export function applyMessage(t: Thread, m: Heard): Thread {
  if (t.msgs.some((x) => x.turnId === m.turnId)) return t;
  const next = restorePending(t, [{ ...m, text: m.text || m.files.join(", ") }]);
  return { ...next, msgs: next.msgs.map((x) => (x.turnId === m.turnId ? { ...x, foreign: true } : x)) };
}

/** A queued message withdrawn before it ran. */
export function dropTurn(t: Thread, turnId: string): Thread {
  if (t.msgs.some((m) => m.turnId === turnId && m.role === "assistant" && m.state === "done")) return t;
  return { ...t, msgs: t.msgs.filter((m) => m.turnId !== turnId) };
}

/** The history fetched again with older rows, put in front of what the page holds. Null when the two can't be
 *  lined up, and the chat has to be loaded afresh. */
export function withEarlier(t: Thread, older: Thread, tag: string): Thread | null {
  const held = t.msgs.filter((m) => m.key.startsWith("h") || m.key.startsWith("e"));
  if (!held.length) return null;
  const probe = held.slice(0, 3);
  const same = (a: Msg | undefined, b: Msg) => !!a && a.role === b.role && a.ts === b.ts && a.text === b.text;
  // Where the page's first row sits in the longer history; the likeliest place when a line repeats.
  const expected = older.msgs.length - held.length;
  const spots = older.msgs.map((_, i) => i)
    .filter((i) => probe.every((m, j) => same(older.msgs[i + j], m)))
    .sort((a, b) => Math.abs(a - expected) - Math.abs(b - expected));
  if (!spots.length) return null;
  // The first row held may have been cut short by the old limit, so the longer history's copy replaces it.
  const front = older.msgs.slice(0, spots[0] + 1).map((m, i) => ({ ...m, key: `e${tag}-${i}` }));
  return { ...t, msgs: [...front, ...t.msgs.slice(t.msgs.indexOf(held[0]) + 1)] };
}

/** A chat opened while a reply is running: what history holds of it so far goes into the activity box, under a
 *  placeholder the reply's `done` settles, as the phone shows a running turn. */
export function adoptRunning(t: Thread, turnId: string, now: number): Thread {
  if (!turnId || t.msgs.some((m) => m.turnId === turnId)) return t;
  const last = t.msgs[t.msgs.length - 1];
  const sofar = last?.role === "assistant" && !last.state ? last : null;
  const said = sofar?.text ? [{ kind: "reasoning", label: sofar.text.split("\n")[0].slice(0, 160), detail: sofar.text, at: sofar.ts }] : [];
  const placeholder: Msg = { key: `a-${turnId}`, role: "assistant", text: "", ts: sofar?.ts || now, turnId, state: "live" };
  return { ...t, steps: [...(sofar?.steps ?? []), ...said].slice(-STEP_CAP), msgs: [...(sofar ? t.msgs.slice(0, -1) : t.msgs), placeholder] };
}

/** Stop ends every open turn in the chat; whatever text already arrived stays. */
export function stopOpen(t: Thread): Thread {
  return { ...t, steps: [], status: "", msgs: t.msgs.map((m) => (isOpen(m) ? { ...m, state: "stopped" } : m)) };
}

export function stopTurn(t: Thread, turnId: string): Thread {
  return patchTurn(t, turnId, (m) => (isOpen(m) ? { ...m, state: "stopped" } : m));
}

/** Waiting is only what the server says is waiting: row order proves nothing. */
export function applyWaiting(t: Thread, waiting: string[]): Thread {
  let changed = false;
  const msgs = t.msgs.map((m) => {
    if (!isOpen(m)) return m;
    const state: TurnState = waiting.includes(m.turnId!) ? "waiting" : "live";
    if (state === m.state) return m;
    changed = true;
    return { ...m, state };
  });
  return changed ? { ...t, msgs } : t;
}

export function addNote(t: Thread, text: string, now: number): Thread {
  const last = t.msgs[t.msgs.length - 1];
  if (last?.role === "tool" && last.text === text) return t;
  return { ...t, msgs: [...t.msgs, { key: `n-${now}-${t.msgs.length}`, role: "tool", text, ts: now }] };
}

function parse(data: string): Record<string, unknown> {
  try {
    const o = JSON.parse(data) as unknown;
    return o && typeof o === "object" ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A `message` event's message, or null when it carries none. */
export function heardOf(data: string): Heard | null {
  const o = parse(data);
  const files = Array.isArray(o.files) ? o.files.filter((f): f is string => typeof f === "string") : [];
  const turnId = str(o.turnId);
  return turnId && (str(o.text) || files.length) ? { turnId, text: str(o.text), files, at: Number(o.at) || 0 } : null;
}

/** One stream event applied to the thread. Unknown events and malformed frames change nothing. */
export function applyEvent(t: Thread, event: string, data: string, now: number): Thread {
  const o = parse(data);
  switch (event) {
    case "message": {
      const turnId = str(o.turnId);
      if (!turnId) return t;
      if (o.cancelled === true) return dropTurn(t, turnId);
      const heard = heardOf(data);
      return heard ? applyMessage(t, heard) : t;
    }
    case "delta":
      return applyDelta(t, str(o.delta), str(o.turnId));
    case "step":
      return str(o.label) ? applyStep(t, { kind: str(o.kind), label: str(o.label), detail: str(o.detail), at: Number(o.at) || now }) : t;
    case "status": {
      const turnId = str(o.turnId);
      if (turnId && !openTurns(t).some((m) => m.turnId === turnId)) return t;
      return { ...t, status: str(o.text) };
    }
    case "done":
      if (!str(o.turnId)) return t;
      return applyDone(t, {
        text: str(o.text), turnId: str(o.turnId), at: Number(o.at) || 0,
        messageID: str(o.messageID) || undefined, error: str(o.error) || undefined, code: str(o.code) || undefined,
      }, now);
    case "compact": {
      const status = str(o.status);
      if (status !== "ended" && status !== "failed") return t;
      return addNote(t, status === "ended" ? "context compacted" : `compaction failed ${str(o.detail)}`.trim(), now);
    }
    case "background": {
      const label = str(o.label);
      return str(o.status) && label ? addNote(t, `background job ${str(o.status)}: ${label}`, now) : t;
    }
    default:
      return t;
  }
}
