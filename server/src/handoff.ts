/** Continue in… : the context packet that seeds a chat on another backend.
 *
 *  POST /api/handoff/context {backend, sessionID, chatId?, targetBackend, title?, model?, budgetTokens?}
 *    → {ok, packet, stats}
 *
 *  The packet is built from the SOURCE backend's own history, never from the app's local copy: that
 *  backend's latest compaction summary, then the turns since it (the unsummarised tail), plus the chat's
 *  agentbook (decisions, open items), its goal and the files it changed recently, all inside a token
 *  budget. The app sends the packet as the destination chat's first turn, so the destination model reads
 *  it and it becomes part of that backend's own session history.
 *
 *  Per backend:
 *  - claude: the last `isCompactSummary` line of the transcript, then the lines after it.
 *  - codex: its compaction summary is encrypted, so "summary" is the messages Codex itself retained at
 *    its last compaction (retained_context), labelled as such; then the rollout's messages after it.
 *  - opencode: the newest `compaction` message's summary, then the messages after it.
 *  - agy (and anything else with history()): no summary, the recent tail only. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readBook, stripAgentbook } from "./agentbook.js";
import { getGoal } from "./goals.js";
import type { Json } from "./util.js";

export type Turn = { role: "user" | "assistant"; text: string };
export type SummaryKind = "compacted" | "retained" | "none";
export interface HandoffSource {
  summary: string;
  summaryKind: SummaryKind;
  /** Messages since the summary, oldest first. */
  tail: Turn[];
  /** Files the agent changed since the summary, most recent last, deduplicated. */
  files: string[];
}
export interface HandoffStats {
  budgetTokens: number;
  approxTokens: number;
  summaryKind: SummaryKind;
  summaryChars: number;
  summaryTruncated: boolean;
  tailMessages: number;
  tailOmitted: number;
  files: number;
  notes: boolean;
  goal: boolean;
}

export const DEFAULT_BUDGET_TOKENS = 6000;
const MIN_BUDGET = 1500;
const MAX_BUDGET = 20_000;
const CHARS_PER_TOKEN = 4;
const MAX_MESSAGE_CHARS = 3000;
const MAX_FILES = 40;

const LABEL: Record<string, string> = { claude: "Claude", codex: "Codex", opencode: "OpenCode", agy: "Antigravity" };
export const backendLabel = (b: string): string => LABEL[b] ?? b;

/** Text the harness injects into user turns (agentbook, incognito, delivery context, environment): not the person's words. */
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>\s*/g;

export function cleanUserText(text: string): string {
  let t = stripAgentbook(text).replace(SYSTEM_REMINDER, "");
  t = t.replace(/^<incognito>[\s\S]*?<\/incognito>\s*/, "");
  t = t.replace(/^<terminus-handoff\b[\s\S]*?<\/terminus-handoff>\s*/, "[earlier hand-off context]");
  return t.trim();
}

const INJECTED_USER = /^(<environment_context|<user_instructions|<permissions instructions|# AGENTS\.md instructions|<turn_aborted|<subagent_notification)/;

function push(out: Turn[], role: Turn["role"], text: string): void {
  const t = role === "user" ? cleanUserText(text) : text.trim();
  if (!t) return;
  const prev = out[out.length - 1];
  if (prev && prev.role === role && role === "assistant") { prev.text += "\n\n" + t; return; }
  out.push({ role, text: t });
}

function addFile(files: string[], f: unknown): void {
  if (typeof f !== "string" || !f.trim() || f.length > 400) return;
  const p = f.trim();
  const i = files.indexOf(p);
  if (i >= 0) files.splice(i, 1);
  files.push(p);
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function contentText(c: unknown): string {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((x) => {
    const o = rec(x);
    return o.type === "text" || o.type === "input_text" || o.type === "output_text" ? str(o.text) : "";
  }).filter(Boolean).join("\n");
}

/** Claude Code's own wrapper around a compaction summary: drop it, keep the summary. */
export function cleanClaudeSummary(s: string): string {
  return s
    .replace(SYSTEM_REMINDER, "")
    .trim()
    .replace(/^This session is being continued from a previous conversation[^\n]*\n+/, "")
    .replace(/^Summary:\s*\n/, "")
    .split("\n")
    .filter((l) => !/read the full transcript at:|Continue the conversation from where it left off|^Please continue the conversation/i.test(l))
    .join("\n")
    .trim();
}

/** Pure: a Claude Code transcript (jsonl) → summary + tail + files. */
export function claudeHandoffSource(raw: string): HandoffSource {
  const lines = raw.split("\n");
  let start = 0;
  let summary = "";
  lines.forEach((ln, i) => {
    if (!ln.includes("isCompactSummary")) return;
    try {
      const o = JSON.parse(ln) as Record<string, unknown>;
      if (o.isCompactSummary === true) { summary = cleanClaudeSummary(contentText(rec(o.message).content)); start = i + 1; }
    } catch { /* torn line */ }
  });
  const tail: Turn[] = [];
  const files: string[] = [];
  for (const ln of lines.slice(start)) {
    if (!ln) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(ln) as Record<string, unknown>; } catch { continue; }
    if ((o.type !== "user" && o.type !== "assistant") || o.isSidechain === true || o.isMeta === true || o.isCompactSummary === true) continue;
    const content = rec(o.message).content;
    if (o.type === "assistant" && Array.isArray(content)) {
      for (const b of content) {
        const x = rec(b);
        if (x.type === "tool_use" && /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(str(x.name))) {
          const inp = rec(x.input);
          addFile(files, inp.file_path ?? inp.notebook_path);
        }
      }
    }
    const text = contentText(content);
    if (!text.trim() || /^<(command-|local-command-)/.test(text.trim())) continue;
    push(tail, o.type as Turn["role"], text);
  }
  return { summary, summaryKind: summary ? "compacted" : "none", tail, files };
}

/** Pure: a Codex rollout (jsonl) → retained-at-compaction recap + tail + files. */
export function codexHandoffSource(raw: string): HandoffSource {
  const lines = raw.split("\n");
  let start = 0;
  let summary = "";
  let kind: SummaryKind = "none";
  lines.forEach((ln, i) => {
    if (!ln.includes('"compacted"')) return;
    try {
      const o = JSON.parse(ln) as Record<string, unknown>;
      if (o.type !== "compacted") return;
      const p = rec(o.payload);
      start = i + 1;
      const plain = str(p.message).trim();
      if (plain) { summary = plain; kind = "compacted"; return; }
      const rc = rec(p.retained_context);
      const all: Array<{ order: number; role: Turn["role"]; text: string }> = [];
      for (const [k, role] of [["user_messages", "user"], ["assistant_messages", "assistant"]] as const) {
        const arr = Array.isArray(rc[k]) ? (rc[k] as unknown[]) : [];
        for (const m of arr) {
          const r = rec(m);
          const t = role === "user" ? cleanUserText(str(r.text)) : str(r.text).trim();
          if (t && !INJECTED_USER.test(t)) all.push({ order: Number(r.order) || 0, role, text: t });
        }
      }
      all.sort((a, b) => a.order - b.order);
      summary = all.map((m) => `${m.role === "user" ? "User" : "Codex"}: ${m.text.length > 700 ? m.text.slice(0, 700).trimEnd() + " …" : m.text}`).join("\n\n");
      kind = summary ? "retained" : "none";
    } catch { /* torn line */ }
  });
  const tail: Turn[] = [];
  const files: string[] = [];
  for (const ln of lines.slice(start)) {
    if (!ln.includes("response_item")) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(ln) as Record<string, unknown>; } catch { continue; }
    if (o.type !== "response_item") continue;
    const p = rec(o.payload);
    if (p.type === "message" && (p.role === "user" || p.role === "assistant")) {
      const text = contentText(p.content);
      if (p.role === "user" && INJECTED_USER.test(text.trim())) continue;
      push(tail, p.role as Turn["role"], text);
    } else if ((p.type === "custom_tool_call" || p.type === "function_call") && str(p.name) === "apply_patch") {
      let patch = str(p.input);
      if (!patch) { try { patch = str(rec(JSON.parse(str(p.arguments))).input); } catch { /* not json */ } }
      for (const m of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) addFile(files, m[1]);
    }
  }
  return { summary, summaryKind: kind, tail, files };
}

/** OpenCode message-list rows (any order) → summary + tail + files. Loose shape: see opencode-proxy ListedMsg. */
export function opencodeHandoffSource(
  rows: Array<Record<string, unknown>>,
  summaryOf: (m: never) => string,
  textOf: (m: never) => string,
): HandoffSource {
  const chrono = [...rows].sort((a, b) => (Number(rec(a.time).created) || 0) - (Number(rec(b.time).created) || 0));
  let start = 0;
  let summary = "";
  chrono.forEach((m, i) => {
    if (m.type !== "compaction") return;
    const s = summaryOf(m as never);
    if (s) { summary = s; start = i + 1; }
  });
  const tail: Turn[] = [];
  const files: string[] = [];
  for (const m of chrono.slice(start)) {
    if (m.type !== "user" && m.type !== "assistant") continue;
    if (Array.isArray(m.content)) {
      for (const part of m.content) {
        const x = rec(part);
        if (x.type === "tool" && /^(edit|write|patch|multiedit)$/i.test(str(x.name))) {
          const inp = rec(rec(x.state).input);
          addFile(files, inp.filePath ?? inp.file_path ?? inp.path);
        }
      }
    }
    push(tail, m.type as Turn["role"], textOf(m as never));
  }
  return { summary, summaryKind: summary ? "compacted" : "none", tail, files };
}

/** Any backend's plain history (agy and fallbacks): no summary, recent tail only. */
export function historyHandoffSource(messages: Array<{ role: string; text: string }>): HandoffSource {
  const tail: Turn[] = [];
  for (const m of messages) if (m.role === "user" || m.role === "assistant") push(tail, m.role, m.text);
  return { summary: "", summaryKind: "none", tail, files: [] };
}

function clip(s: string, max: number): { text: string; cut: boolean } {
  if (s.length <= max) return { text: s, cut: false };
  // Long messages keep their opening and their end, where conclusions usually are.
  const head = Math.floor(max * 0.7);
  const tail = max - head - 20;
  return { text: `${s.slice(0, head).trimEnd()}\n[…]\n${s.slice(s.length - Math.max(0, tail)).trimStart()}`, cut: true };
}

export interface PacketInput {
  source: HandoffSource;
  sourceBackend: string;
  targetBackend: string;
  title: string;
  model?: string;
  notes?: string;
  goal?: string;
  budgetTokens?: number;
}

/** Pure: the packet text and what went into it, inside the budget. */
export function buildHandoffPacket(inp: PacketInput): { packet: string; stats: HandoffStats } {
  const budgetTokens = Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, Math.round(inp.budgetTokens ?? DEFAULT_BUDGET_TOKENS)));
  const total = budgetTokens * CHARS_PER_TOKEN;
  const from = backendLabel(inp.sourceBackend);
  const title = inp.title.replace(/["<>]/g, "").trim().slice(0, 80) || "untitled";
  const head =
    `<terminus-handoff from="${from}" chat="${title}">\n` +
    `You are taking over a conversation that started with ${from}${inp.model ? ` (${inp.model})` : ""} in Terminus. ` +
    `This message is the hand-off, not a new task: it carries the earlier context as ${from} left it. Treat it as your own working memory ` +
    `and don't redo finished work.\n\n` +
    `Reply in at most 5 short lines: where things stand, what is still open, and the next step you would take. ` +
    `Don't run tools or start work now; the user's next message says what to do.\n`;
  const foot = `</terminus-handoff>`;
  const parts: string[] = [];
  let used = head.length + foot.length;

  const goal = (inp.goal ?? "").trim();
  if (goal) { const g = `\n## Goal\n${clip(goal, 400).text}\n`; parts.push(g); used += g.length; }

  const notesRaw = (inp.notes ?? "").trim();
  if (notesRaw) {
    const n = `\n## Working notes (decisions, open items, references)\n${clip(notesRaw, Math.floor(total * 0.15)).text}\n`;
    parts.push(n); used += n.length;
  }

  const files = inp.source.files.slice(-MAX_FILES);
  if (files.length) {
    const f = `\n## Files changed recently\n${files.map((x) => `- ${x}`).join("\n")}\n`.slice(0, 2400);
    parts.push(f); used += f.length;
  }

  let summaryChars = 0;
  let summaryTruncated = false;
  const sum = inp.source.summary.trim();
  if (sum) {
    const label = inp.source.summaryKind === "retained"
      ? `Earlier conversation (${from} keeps its compaction summary encrypted; these are the messages it retained)`
      : `Summary of the earlier conversation (${from}'s own compaction)`;
    const c = clip(sum, Math.floor(total * 0.4));
    summaryChars = c.text.length;
    summaryTruncated = c.cut;
    const s = `\n## ${label}\n${c.text}\n`;
    parts.push(s); used += s.length;
  }

  // The tail fills what is left, newest first, so the latest state always makes it in.
  const room = Math.max(0, total - used - 120);
  const picked: string[] = [];
  let left = room;
  for (let i = inp.source.tail.length - 1; i >= 0 && left > 200; i--) {
    const m = inp.source.tail[i];
    const who = m.role === "user" ? "User" : from;
    const body = clip(m.text, Math.min(MAX_MESSAGE_CHARS, left - who.length - 10)).text;
    const block = `### ${who}\n${body}\n`;
    picked.unshift(block);
    left -= block.length + 1;
  }
  const omitted = inp.source.tail.length - picked.length;
  if (picked.length) {
    const label = `\n## Recent conversation${sum ? " since that summary" : ""} (oldest first${omitted > 0 ? `; ${omitted} earlier message${omitted === 1 ? "" : "s"} left out` : ""})\n`;
    parts.push(label + picked.join("\n"));
  } else if (!sum) {
    parts.push("\n## Recent conversation\n(none: the source chat has no messages yet)\n");
  }

  const packet = head + parts.join("") + "\n" + foot;
  return {
    packet,
    stats: {
      budgetTokens,
      approxTokens: Math.ceil(packet.length / CHARS_PER_TOKEN),
      summaryKind: sum ? inp.source.summaryKind : "none",
      summaryChars,
      summaryTruncated,
      tailMessages: picked.length,
      tailOmitted: Math.max(0, omitted),
      files: files.length,
      notes: !!notesRaw,
      goal: !!goal,
    },
  };
}

/** The Codex rollout for a thread id (newest match), searching ~/.codex/sessions by file name. */
export function codexRolloutFile(threadId: string, root = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions")): string | null {
  if (!/^[0-9a-f-]{20,64}$/i.test(threadId)) return null;
  let best: { f: string; t: number } | null = null;
  const walk = (dir: string, depth: number): void => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      const p = join(dir, n);
      if (n.endsWith(`-${threadId}.jsonl`)) {
        try { const t = statSync(p).mtimeMs; if (!best || t > best.t) best = { f: p, t }; } catch { /* gone */ }
      } else if (depth < 4 && !n.includes(".")) walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return best ? (best as { f: string }).f : null;
}

/** The source's history for a hand-off, read from the backend itself. */
export async function loadHandoffSource(backend: string, sessionID: string): Promise<HandoffSource> {
  if (backend === "claude") {
    const { claudeSessionFile } = await import("./backends/claude.js");
    if (!/^[0-9a-f-]{36}$/i.test(sessionID)) throw new HandoffError(400, "bad sessionID");
    const file = claudeSessionFile(sessionID);
    if (!file) throw new HandoffError(404, "no such session");
    return claudeHandoffSource(readFileSync(file, "utf8"));
  }
  if (backend === "codex") {
    const file = codexRolloutFile(sessionID);
    if (file) return codexHandoffSource(readFileSync(file, "utf8"));
    // No rollout on disk (other CODEX_HOME): the thread's own history through the app-server.
    const { getAdapter } = await import("./backends/registry.js");
    const h = await getAdapter("codex").history!({ chatId: "", remoteSessionId: sessionID, limit: 100_000 } as never);
    return historyHandoffSource(h.messages);
  }
  if (backend === "opencode") {
    if (!/^ses_[A-Za-z0-9]{6,64}$/.test(sessionID)) throw new HandoffError(400, "bad sessionID");
    const { messageListOnce, compactionSummary, listedText } = await import("./opencode-proxy.js");
    const rows = await messageListOnce(sessionID, 400);
    return opencodeHandoffSource(rows as never, compactionSummary as never, listedText as never);
  }
  const { getAdapter } = await import("./backends/registry.js");
  const { parseBackendId } = await import("./backends/registry.js");
  const adapter = getAdapter(parseBackendId(backend));
  if (!adapter.history) throw new HandoffError(501, "this backend can't read its history");
  const h = await adapter.history({ chatId: "", remoteSessionId: sessionID, limit: 400 } as never);
  return historyHandoffSource(h.messages);
}

export class HandoffError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function handleHandoffContext(req: IncomingMessage, res: ServerResponse, json: Json, body: Record<string, unknown>): Promise<void> {
  const backend = str(body.backend).trim();
  const sessionID = str(body.sessionID).trim().slice(0, 200);
  const chatId = str(body.chatId).trim().slice(0, 80);
  const target = str(body.targetBackend).trim();
  if (!backend || !target) return json(res, 400, { error: "backend and targetBackend are required" });
  if (!sessionID) return json(res, 409, { error: "no_session", message: "This chat has no backend session yet, so there is nothing to hand off." });
  try {
    const source = await loadHandoffSource(backend, sessionID);
    let goal = "";
    try { const g = chatId ? getGoal(chatId) : null; if (g && g.status !== "complete") goal = g.objective; } catch { /* no goal */ }
    const { packet, stats } = buildHandoffPacket({
      source,
      sourceBackend: backend,
      targetBackend: target,
      title: str(body.title),
      model: str(body.model) || undefined,
      notes: chatId ? readBook(backend, chatId) : "",
      goal,
      budgetTokens: typeof body.budgetTokens === "number" ? body.budgetTokens : undefined,
    });
    json(res, 200, { ok: true, packet, stats });
  } catch (e) {
    if (e instanceof HandoffError) return json(res, e.status, { error: e.message });
    const msg = e instanceof Error ? e.message : String(e);
    json(res, 502, { error: "could not read the source history", detail: msg.slice(0, 200) });
  }
}
