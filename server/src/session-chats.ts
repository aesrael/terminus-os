/** Which app chat a backend session belongs to, so another client (the web app) can use the same chat id:
 *  deliveries, queued turns and the live stream are all filed by it. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { runDir } from "./paths.js";
import { cleanSessionPreview } from "./session-preview.js";

const CAP = 2000;
// node --test children must never write the real file.
const defaultFile = () => join(process.env.NODE_TEST_CONTEXT ? join(tmpdir(), "terminus-test-run") : runDir(), "session-chats.json");

export function sessionChats(file: string = defaultFile()): Record<string, string> {
  try {
    const o = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, string>) : {};
  } catch { return {}; }
}

export function noteSessionChat(sessionID: string, chatId: string, file: string = defaultFile()): void {
  if (!sessionID || !chatId) return;
  const all = sessionChats(file);
  if (all[sessionID] === chatId) return;
  delete all[sessionID];
  all[sessionID] = chatId;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-CAP))), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch { /* best effort: the next turn writes it again */ }
}

export interface Reply { chatId: string; text: string; at: number }
export interface ListedSession { id: string; preview?: string; chatId?: string }

/** Adds each session's chat id and, from that chat's newest settled reply, its preview line. A session not yet
 *  recorded is matched when its last transcript line is a reply some chat received. */
export function withChats<T extends ListedSession>(
  sessions: T[], replies: Iterable<Reply>, preferReply: boolean, file: string = defaultFile(),
): T[] {
  const known = sessionChats(file);
  const newest = new Map<string, Reply>();
  const byText = new Map<string, string>();
  for (const r of [...replies].sort((a, b) => a.at - b.at)) {
    const line = cleanSessionPreview(r.text);
    if (!line) continue;
    newest.set(r.chatId, { ...r, text: line });
    byText.set(line, r.chatId);
  }
  return sessions.map((s) => {
    const matched = known[s.id] ? undefined : s.preview ? byText.get(s.preview) : undefined;
    if (matched) noteSessionChat(s.id, matched, file);
    const chatId = known[s.id] ?? matched;
    if (!chatId) return s;
    const latest = newest.get(chatId)?.text;
    const preview = preferReply ? latest ?? s.preview : s.preview ?? latest;
    return { ...s, chatId, ...(preview ? { preview } : {}) };
  });
}
