/** Web thread state → the rows the phone's renderer draws (android ChatMessage). Pure, tested in
 *  test/page.test.ts. */
import type { InboxEntry } from "./api.ts";
import type { Msg, Step, Thread } from "./turns.ts";

export interface PageMessage {
  role: "user" | "assistant" | "tool" | "error" | "event" | "compact";
  attachment?: string; moreAttachments?: string[];
  text: string; ts: number; turnId?: string; settled?: boolean; sendFailed?: boolean; failError?: string;
  card?: string; eventTitle?: string; stepsJson?: string;
}
export interface Page {
  messages: PageMessage[]; progress?: Step[]; waiting: string[];
  /** Rows above the ones drawn: a count, or -1 when the server holds more than this page has fetched. */
  hidden?: number;
}

/** The newest rows only, as the phone does for long chats; "show earlier" draws this many more. */
export const PAGE_ROWS = 150;

const DELIVERED = /^\s*\[Delivered in this chat by a scheduled[^\n]*\]\n[\s\S]*?\[end of delivered context\]\s*/;
/** Text the agent's harness writes into the user's side of a transcript; the phone never shows it. */
const HARNESS = /<(system-reminder|task-notification|local-command-caveat|local-command-stdout|command-name|command-message|command-args)>[\s\S]*?<\/\1>/g;
/** What the person typed, without the deliveries and harness notes the agent was handed with it. */
export const withoutDelivered = (text: string): string => text.replace(DELIVERED, "").replace(HARNESS, "").trim();

/** A delivery as the phone stores it (InboxWorker.landInboxEntry). */
export function deliveryRow(e: InboxEntry): PageMessage | null {
  const card = !e.card ? undefined : typeof e.card === "string" ? e.card : JSON.stringify(e.card);
  if (e.kind === "event") return { role: "event", eventTitle: e.title || e.job, text: e.body, ts: e.at, card };
  const text = e.title ? `${e.title}\n${e.body}` : e.body;
  return text.trim() ? { role: "assistant", text, ts: e.at, settled: true, card } : null;
}

function row(m: Msg, failed: Map<string, string>, origin: string): PageMessage[] {
  const base = { ts: m.ts, turnId: m.turnId };
  if (m.role === "user") {
    const typed = withoutDelivered(m.text);
    const files = m.files?.length ? `📎 ${m.files.join(", ")}` : "";
    const text = files && typed !== m.files!.join(", ") ? `${typed}\n${files}` : typed;
    // The renderer takes web addresses; the frame brings them back to this server.
    const [attachment, ...moreAttachments] = (m.attachments ?? []).map((path) => origin + encodeURI(path));
    if (!text.trim() && !attachment) return [];
    const why = m.turnId ? failed.get(m.turnId) : undefined;
    return [{ role: "user", text, ...base, ...(attachment ? { attachment, moreAttachments } : {}), ...(why === undefined ? {} : { sendFailed: true, failError: why }) }];
  }
  if (m.role === "tool" || m.role === "compact" || m.role === "error") return [{ role: m.role, text: m.text, ts: m.ts }];
  // Answered together with an earlier turn: the phone's pointer row, which draws nothing.
  if (m.merged) return [{ role: "tool", text: "Answered together with the reply above.", ...base }];
  if (m.state === "live" || m.state === "waiting") return [{ role: "assistant", text: m.text || "…", settled: false, ...base }];
  const stepsJson = m.steps?.length ? JSON.stringify(m.steps) : undefined;
  const reply: PageMessage = { role: "assistant", text: m.text, settled: true, stepsJson, ...base };
  if (m.state === "error") {
    // A send that never ran is marked on the message itself.
    if (m.local && failed.has(m.turnId ?? "")) return [];
    return [...(m.text ? [reply] : []), { role: "error", text: m.error || "The reply failed.", ts: m.ts }];
  }
  if (m.state === "stopped") return [{ ...reply, text: m.text || "Stopped." }];
  return m.text || stepsJson ? [reply] : [];
}

export function pageOf(t: Thread, deliveries: InboxEntry[] = [], origin = "", shown = PAGE_ROWS, more = false): Page {
  const sent = new Set(t.msgs.filter((m) => m.role === "user" && m.turnId).map((m) => m.turnId!));
  const failed = new Map(t.msgs
    .filter((m) => m.role === "assistant" && m.state === "error" && m.local && sent.has(m.turnId!))
    .map((m) => [m.turnId!, m.error ?? ""]));
  const messages = t.msgs.flatMap((m) => row(m, failed, origin));
  const said = new Set(messages.filter((m) => m.role === "assistant").map((m) => m.text.trim()));
  for (const e of deliveries) {
    const d = deliveryRow(e);
    // The history already holds a reply the chat's own agent wrote.
    if (!d || said.has(d.text.trim()) || said.has(e.body.trim())) continue;
    const after = messages.findIndex((m) => m.ts > d.ts);
    messages.splice(after < 0 ? messages.length : after, 0, d);
  }
  const open = t.msgs.filter((m) => m.role === "assistant" && (m.state === "live" || m.state === "waiting"));
  // A count is only shown when it is all of them.
  const hidden = more ? -1 : Math.max(0, messages.length - shown);
  return {
    ...(hidden ? { hidden } : {}),
    messages: messages.slice(-shown),
    progress: open.length && t.steps.length ? t.steps : undefined,
    waiting: open.filter((m) => m.state === "waiting").map((m) => m.turnId!),
  };
}
