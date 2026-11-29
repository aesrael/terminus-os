/** A Claude transcript as the phone's thread shows it, for clients that keep no copy of their own (the web app,
 *  `GET /api/history?view=thread`): one reply per message (its closing words, with the work behind it as steps),
 *  typed text without what the harness wrapped around it, attachments as gallery paths, messages sent while a
 *  reply was running, and compactions as a divider. */
import { stripAgentbook } from "./agentbook.js";

export interface ThreadStep { kind: "tool" | "reasoning"; label: string; detail: string; at: number }
export interface ThreadRow { role: "user" | "assistant" | "compact" | "error"; text: string; at?: number; steps?: ThreadStep[]; files?: string[] }

const STEP_CAP = 40;
const DELIVERED = /^\s*\[Delivered in this chat by a scheduled[^\]]*\][\s\S]*?(?:\[end of delivered context\]|$)\s*/;
const HARNESS_BLOCK = /<(system-reminder|task-notification|agentbook)>[\s\S]*?<\/\1>/g;
/** Whole messages the harness writes into the user's side of the transcript. */
const HARNESS_LINE = /^(<task-notification>|<command-|<local-command-|\[SYSTEM NOTIFICATION|\[Request interrupted)/;
const ATTACHED = /\s*Attached files \(read them with your file tools\):\n((?:- [^\n]*(?:\n|$))+)/;
const STAMP = /^\[\d{2} [A-Za-z]{3,4},? \d{2}:\d{2}\] /;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const blocks = (content: unknown): Obj[] => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.map(obj) : []);
const textOfContent = (content: unknown): string => blocks(content).filter((b) => b.type === "text").map((b) => str(b.text)).join("\n").trim();

/** What the person sent: their words and the gallery paths of their files. */
export function sentMessage(raw: string): { text: string; files: string[] } {
  let text = stripAgentbook(raw).replace(HARNESS_BLOCK, "").trim().replace(DELIVERED, "").replace(STAMP, "");
  const files: string[] = [];
  const note = ATTACHED.exec(text);
  if (note) {
    for (const line of note[1].split("\n")) {
      const path = /^- (.+?)(?: \([\w.+-]+\/[\w.+-]+\))?$/.exec(line.trim())?.[1] ?? "";
      const at = path.indexOf("/artifacts/");
      if (at >= 0 && !path.includes("/..")) files.push(`/terminus/${path.slice(at + "/artifacts/".length)}`);
    }
    text = text.replace(ATTACHED, "");
  }
  return { text: text.trim(), files };
}

/** Finished rows a parser holds (a thread shows far fewer), and what it trims back to. */
const ROW_CAP = 600;
const ROW_KEEP = 400;

/** Reads a transcript a line at a time, so lines added later cost only themselves (claude-history.ts). */
export function threadParser(summarize: (input: unknown) => string): { push: (line: string) => void; rows: () => ThreadRow[] } {
  const out: ThreadRow[] = [];
  let steps: ThreadStep[] = [];
  /** Words since the last tool call: the reply, unless more work follows them. */
  let words: string[] = [];
  let at = 0;

  const add = (row: ThreadRow): void => {
    out.push(row);
    if (out.length > ROW_CAP) out.splice(0, out.length - ROW_KEEP);
  };
  /** The reply as it stands; leaves the parser as it was. */
  const reply = (): ThreadRow | null => {
    const mine = [...steps];
    let text = words.join("\n\n");
    // A reply that ended on a tool call: its last narration is the closest thing to an answer.
    if (!text) {
      const last = mine.map((s) => s.kind).lastIndexOf("reasoning");
      if (last >= 0) text = mine.splice(last, 1)[0].detail;
    }
    return text || mine.length ? { role: "assistant", text, at, ...(mine.length ? { steps: mine.slice(-STEP_CAP) } : {}) } : null;
  };
  const endReply = (): void => {
    const done = reply();
    if (done) add(done);
    steps = [];
    words = [];
  };
  const sent = (rawText: string, when: number): void => {
    const { text, files } = sentMessage(rawText);
    if (!text && !files.length) return;
    const last = out.at(-1);
    if (last?.role === "user" && last.text === text) return;
    add({ role: "user", text, at: when, ...(files.length ? { files } : {}) });
  };

  const push = (line: string): void => {
    if (!line) return;
    let o: Obj;
    try { o = obj(JSON.parse(line)); } catch { return; }
    if (o.isSidechain === true) return;
    const when = Date.parse(str(o.timestamp)) || 0;
    if (o.type === "attachment") {
      const a = obj(o.attachment);
      // Typed while the reply was running: it sits above that reply, as on the phone.
      if (a.type === "queued_command" && a.commandMode === "prompt") {
        const prompt = typeof a.prompt === "string" ? a.prompt : textOfContent(a.prompt);
        sent(prompt, when || Date.parse(str(a.timestamp)) || 0);
      }
      return;
    }
    if (o.isCompactSummary === true) {
      // Between replies the divider follows the finished one; in the middle of a reply it sits above it.
      if (words.length) endReply();
      add({ role: "compact", text: "", at: when });
      return;
    }
    if (o.isMeta === true) return;
    const content = obj(o.message).content;
    if (o.type === "user") {
      const text = textOfContent(content);
      if (!text) return; // a tool's result
      endReply();
      if (!HARNESS_LINE.test(stripAgentbook(text).trim())) sent(text, when);
    } else if (o.type === "assistant") {
      if (o.isApiErrorMessage === true) {
        endReply();
        add({ role: "error", text: textOfContent(content) || "The reply failed.", at: when });
        return;
      }
      for (const b of blocks(content)) {
        if (b.type === "text" && str(b.text).trim()) { words.push(str(b.text).trim()); at = when; }
        else if (b.type === "tool_use") {
          if (words.length) {
            const said = words.join("\n\n");
            steps.push({ kind: "reasoning", label: said.split("\n")[0].slice(0, 160), detail: said, at: at || when });
            words = [];
          }
          steps.push({ kind: "tool", label: `run ${str(b.name) || "tool"}`, detail: summarize(b.input).slice(0, 160), at: when });
          at = when;
        }
      }
    }
  };

  return {
    push,
    rows: () => {
      const open = reply();
      return open ? [...out, open] : [...out];
    },
  };
}

export function claudeThread(raw: string, summarize: (input: unknown) => string): ThreadRow[] {
  const parser = threadParser(summarize);
  for (const line of raw.split("\n")) parser.push(line);
  return parser.rows();
}
