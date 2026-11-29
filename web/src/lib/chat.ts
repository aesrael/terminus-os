/** The thread's controls as the Android app behaves (QuoteDraft.kt, ContextRingView.kt, MainContext.kt,
 *  MainSlash.kt, MainThreadMenu.kt, BackendUi.kt). Pure, tested in test/chat.test.ts. */
import type { Command, ContextInfo, Goal } from "./api.ts";
import type { Msg } from "./turns.ts";

export interface Quote { excerpt: string; comment: string }
export const MAX_QUOTES = 8;

export const cleanQuote = (raw: string): string =>
  raw.split("\n").map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean).join("\n").slice(0, 600).trim();

/** Each quote as a markdown blockquote followed by its note, then the message itself. */
export function wireQuotes(quotes: Quote[], text: string): string {
  if (!quotes.length) return text;
  const parts = quotes.map((q) => {
    const block = q.excerpt.split("\n").map((l) => `> ${l}`).join("\n");
    return q.comment.trim() ? `${block}\n${q.comment.trim()}` : block;
  });
  if (text.trim()) parts.push(text);
  return parts.join("\n\n");
}

/** The count inside the ring: 845, 33k, 1.2m. Empty at zero. */
export function ringTokens(n: number): string {
  if (n <= 0) return "";
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  const m = n / 1_000_000;
  return m >= 100 ? `${Math.round(m)}m` : `${Math.round(m * 10) / 10}m`;
}

export function ringOf(c: ContextInfo | null): { used: number; ceiling: number | null; tone: "calm" | "warm" | "full"; label: string } {
  const window = c?.window ?? 0;
  const compactAt = c?.compactAt ?? 0;
  const denom = window > 0 ? window : compactAt;
  const used = c && denom > 0 ? Math.min(1, Math.max(0, c.used / denom)) : 0;
  const ceiling = compactAt > 0 ? (window > 0 ? compactAt / window : 1) : null;
  return {
    used, ceiling: ceiling !== null && ceiling <= 1 ? ceiling : null,
    tone: used >= 0.9 ? "full" : used >= 0.7 ? "warm" : "calm",
    label: used > 0 ? ringTokens(c!.used) : "",
  };
}

export const fmtTokens = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);

/** The context sheet's rows. */
export function contextRows(c: ContextInfo | null): { label: string; sub: string }[] {
  if (!c) return [{ label: "Context", sub: "nothing recorded yet" }];
  const window = c.window ?? 0;
  const rows = [{
    label: "Context",
    sub: c.used <= 0 ? "nothing recorded yet" : window > 0 ? `${fmtTokens(c.used)} of ${fmtTokens(window)} · ${Math.floor((100 * c.used) / window)}%` : `${fmtTokens(c.used)} tokens · window unknown`,
  }];
  if (c.used > 0) rows.push({ label: "Last request", sub: `in ${fmtTokens(c.input ?? 0)} · out ${fmtTokens(c.output ?? 0)} · cache read ${fmtTokens(c.cacheRead ?? 0)} · write ${fmtTokens(c.cacheWrite ?? 0)}` });
  if ((c.totalTokens ?? 0) > 0) {
    const scope = c.backend === "codex" ? "cumulative thread total" : c.backend === "claude" ? "tracked during this server run" : c.backend === "opencode" ? "from up to 300 history messages" : "recorded total";
    rows.push({ label: "Chat total", sub: `${fmtTokens(c.totalTokens!)} tokens · ${scope}` });
  }
  rows.push({ label: "Cost", sub: c.costUsd == null ? "not reported" : `$${c.costUsd.toFixed(2)}${c.backend === "claude" ? " (API-price estimate)" : ""}` });
  rows.push({ label: "Model", sub: [c.model, c.backend].filter(Boolean).join(" · ") || "unknown" });
  const at = c.compactAt ?? 0;
  rows.push({
    label: "Auto-compact",
    sub: at > 0 ? `at ${fmtTokens(at)} tokens · ${c.used <= 0 ? "current usage unknown" : c.used >= at ? "threshold reached" : `${fmtTokens(at - c.used)} remaining`}` : "Default · threshold not reported",
  });
  return rows;
}

/** The chip beside the backend mark: the model picked here, else the one the chat last ran on. */
export function chipLabel(picked: string, lastRan: string, fallback: string): string {
  const short = (m: string) => m.slice(m.lastIndexOf("/") + 1);
  if (picked) return short(picked).slice(0, 8);
  const ran = short(lastRan).replace(/^claude-/, "");
  if (ran) return ran.replace(/-\d.*$/, "").slice(0, 8);
  return fallback ? `Default (${short(fallback).slice(0, 8)})` : "Model";
}

/** Commands this page runs itself, listed first as the phone lists its app commands. */
export const APP_COMMANDS: Command[] = [
  { name: "/new", description: "start a new chat" },
  { name: "/search", description: "filter sessions" },
  { name: "/stop", description: "stop the running reply" },
  { name: "/compact", description: "summarize session into compacted context" },
  { name: "/context", description: "show context window and token details" },
  { name: "/fetch", description: "fetch a page into this chat" },
  { name: "/think", description: "answer carefully" },
];

/** The list under the composer while a command name is being typed. */
export function slashMatches(text: string, backend: Command[]): { app: Command[]; backend: Command[] } {
  if (!text.startsWith("/") || /\s/.test(text)) return { app: [], backend: [] };
  const q = text.toLowerCase();
  const hit = (c: Command) => c.name.toLowerCase().startsWith(q);
  const app = APP_COMMANDS.filter(hit);
  return { app, backend: backend.filter((c) => hit(c) && !APP_COMMANDS.some((a) => a.name === c.name)) };
}

export type Dispatch =
  | { kind: "local"; name: string; arg: string }
  | { kind: "send"; text: string; native?: string }
  | { kind: "unknown"; name: string };

/** What sending a message does when it may be a command. */
export function dispatch(text: string, backendId: string, backend: Command[]): Dispatch {
  const m = /^(\/[\w.:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return { kind: "send", text };
  const name = m[1].toLowerCase();
  const arg = (m[2] ?? "").trim();
  if (name === "/fetch" && arg) return { kind: "send", text: `Fetch and summarize this URL: ${arg}` };
  if (name === "/think" && arg) return { kind: "send", text: `Think carefully and thoroughly before answering: ${arg}` };
  if (APP_COMMANDS.some((c) => c.name === name)) return { kind: "local", name, arg };
  // Claude runs its own commands and skills: the text goes through as a normal prompt.
  if (backendId === "claude") return { kind: "send", text };
  const native = backend.find((c) => c.name.toLowerCase() === name);
  if (native?.skill) return { kind: "send", text: `Use the ${native.name.slice(1)} skill.${arg ? ` ${arg}` : ""}` };
  if (native && backendId === "opencode") return { kind: "send", text, native: native.name.slice(1) };
  return { kind: "unknown", name };
}

export interface ChatFile { name: string; href: string }
const FILE = /\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|m4a|mp3|wav|ogg|opus|pdf|txt|md|csv|json|html|zip|apk|docx|xlsx|pptx)$/i;

/** Files you sent and gallery files replies mention, newest first. Only this server's files are listed. */
export function chatFiles(msgs: Msg[]): ChatFile[] {
  const found = new Map<string, ChatFile>();
  const add = (path: string) => {
    const clean = path.replace(/[.,;:!?)\]"'`*]+$/, "");
    if (!FILE.test(clean) || clean.includes("/..")) return;
    let name = clean.slice(clean.lastIndexOf("/") + 1);
    try { name = decodeURIComponent(name); } catch { /* keep as written */ }
    found.delete(clean);
    found.set(clean, { name, href: clean });
  };
  for (const m of msgs) {
    for (const a of m.attachments ?? []) add(a);
    if (m.role !== "assistant") continue;
    for (const hit of m.text.matchAll(/(?:\/artifacts\/|https?:\/\/[^\s/"'<>()[\]]+:9009\/terminus\/|\]\(\/terminus\/)([^\s"'<>()[\]]+)/g)) add(`/terminus/${hit[1]}`);
  }
  return [...found.values()].reverse();
}

/** Plain-text export: one block per message. */
export function exportText(title: string, who: string, model: string, msgs: Msg[], now: number): string {
  const stamp = (ms: number) => {
    const d = new Date(ms);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  };
  const blocks = msgs.flatMap((m) => {
    if (m.role !== "user" && m.role !== "assistant" && m.role !== "error") return [];
    const files = m.attachments ?? m.files ?? [];
    if (!m.text.trim() && !files.length) return [];
    const label = m.role === "user" ? "You" : m.role === "assistant" ? who : "Error";
    return [[`[${stamp(m.ts)}] ${label}:`, ...(m.text.trim() ? [m.text.trim()] : []), ...files.map((f) => `(attachment: ${f.slice(f.lastIndexOf("/") + 1)})`)].join("\n")];
  });
  return `${title || "untitled"}\nBackend: ${who} · Model: ${model || "default"}\nExported: ${stamp(now)}\n\n${blocks.join("\n\n")}\n`;
}

export function goalText(g: Goal): string {
  const state = g.status === "paused" ? "Goal paused" : g.status === "complete" ? "Goal done" : g.status === "blocked" ? "Goal blocked" : g.loop ? "Goal looping" : "Goal on";
  return `${state} · ${g.objective}`;
}

const SPOKEN_CHUNK = 200;
/** A reply cut into sentence-sized pieces: desktop Chrome goes silent partway through one long utterance.
 *  Web addresses are not read out. */
export function speechChunks(text: string): string[] {
  const clean = text.replace(/https?:\/\/\S+/g, "link").replace(/\s+/g, " ").trim();
  const out: string[] = [];
  // Split only where punctuation ends a word, so "3.5" stays one number.
  for (const sentence of clean.split(/(?<=[.!?;:])\s+/)) {
    for (let rest = sentence.trim(); rest;) {
      let cut = rest.length;
      if (cut > SPOKEN_CHUNK) cut = rest.lastIndexOf(" ", SPOKEN_CHUNK) > 0 ? rest.lastIndexOf(" ", SPOKEN_CHUNK) : SPOKEN_CHUNK;
      const piece = rest.slice(0, cut).trim();
      const last = out.at(-1);
      if (last !== undefined && last.length + piece.length < SPOKEN_CHUNK) out[out.length - 1] = `${last} ${piece}`;
      else if (piece) out.push(piece);
      rest = rest.slice(cut).trim();
    }
  }
  return out;
}
