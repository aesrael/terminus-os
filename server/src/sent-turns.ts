/** Every message the server accepts, from whichever client, kept so the other clients can add it to their own
 *  copy of the chat. A client names itself on each send (`client`) and is never handed its own messages back,
 *  so one it has since edited or cleared can't return. Sends that name no client (an older app) aren't kept.
 *  Open chats hear of a message on their stream (`message`); others ask GET /api/sent-turns?since=<ms>.
 *  File holds message text: same sensitivity as chat content (0600, one week, newest SENT_TURN_CAP). */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { runDir } from "./paths.js";
import type { Json } from "./util.js";

export const SENT_TURN_CAP = 1000;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TEXT_CAP = 32_000;

export interface SentTurn {
  chatId: string; turnId: string; backend: string; sessionID: string; title: string; text: string; files: string[]; at: number;
  /** The sending client's own id; "" for a web page from before clients named themselves. */
  client: string;
  web: boolean;
  /** When it was withdrawn, if it was, while still queued. */
  cancelledAt?: number;
}
/** running: the reply is still coming; done: it settled (text or error); none: nothing more will arrive. */
export interface Outcome { state: "running" | "done" | "none"; reply?: string; error?: string; messageID?: string; doneAt?: number }

// node --test children must never write the real file.
const defaultFile = () => join(process.env.NODE_TEST_CONTEXT ? join(tmpdir(), "terminus-test-run") : runDir(), "sent-turns.json");

/** The server is the file's only writer, so it is read once and then served from memory. */
const held = new Map<string, SentTurn[]>();

function load(file: string): SentTurn[] {
  let turns = held.get(file);
  if (!turns) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as SentTurn[];
      turns = Array.isArray(raw) ? raw.filter((t) => t && typeof t.turnId === "string" && typeof t.chatId === "string") : [];
    } catch {
      turns = [];
    }
    held.set(file, turns);
  }
  return turns;
}

export function sentTurns(file = defaultFile(), now = Date.now()): SentTurn[] {
  return load(file).filter((t) => now - t.at < TTL_MS);
}

function write(turns: SentTurn[], file: string): void {
  const kept = turns.slice(-SENT_TURN_CAP);
  held.set(file, kept);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(kept), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch { /* other clients then miss this one; sending never fails for it */ }
}

const text = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
/** The phone puts job and alert deliveries in front of what was typed (DeliveryContext.kt). */
const DELIVERED = /^\s*\[Delivered in this chat by a scheduled[^\n]*\]\n[\s\S]*?\[end of delivered context\]\s*/;
const cleanClient = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(v) ? v : "");

/** Pure: the record for an accepted /api/chat request, or null when it isn't one to hand on. */
export function sentTurnOf(body: Record<string, unknown>, accepted: Record<string, unknown>, at: number): SentTurn | null {
  const client = cleanClient(body.client);
  const web = body.origin === "web";
  if ((!client && !web) || body.incognito === true) return null;
  const chatId = text(body.chatId, 100).trim();
  const turnId = text(accepted.turnId ?? body.turnId, 100).trim();
  const message = (typeof body.text === "string" ? body.text : "").replace(DELIVERED, "").slice(0, TEXT_CAP);
  const files = Array.isArray(body.files) ? body.files.slice(0, 3).map((f) => text((f as { name?: unknown } | null)?.name, 120)).filter(Boolean) : [];
  if (!chatId || !turnId || (!message.trim() && !files.length)) return null;
  return {
    chatId, turnId, backend: text(body.backend, 20) || "opencode",
    sessionID: text(accepted.sessionID, 200) || text(body.sessionID, 200),
    title: text(body.title, 80), text: message, files, at, client, web,
  };
}

export function noteSentTurn(turn: SentTurn, file = defaultFile()): void {
  const rest = sentTurns(file, turn.at);
  const old = rest.find((t) => t.chatId === turn.chatId && t.turnId === turn.turnId);
  // A resent request keeps the time it was first accepted.
  write([...rest.filter((t) => t !== old), old ? { ...turn, at: old.at } : turn], file);
}

/** Marks a queued message as withdrawn. False when it was never kept. */
export function cancelSentTurn(chatId: string, turnId: string, file = defaultFile(), now = Date.now()): boolean {
  const all = sentTurns(file);
  if (!all.some((t) => t.chatId === chatId && t.turnId === turnId)) return false;
  write(all.map((t) => (t.chatId === chatId && t.turnId === turnId ? { ...t, cancelledAt: now } : t)), file);
  return true;
}

/** What a chat's stream says about a message. */
export const messageEvent = (t: SentTurn): string =>
  JSON.stringify({ turnId: t.turnId, text: t.text, files: t.files, at: t.at, client: t.client });

/** The messages a stream that has just connected may have missed: those still being answered, and those
 *  answered since its replay floor. */
export function missedTurns(
  chatId: string, floor: number, outcome: (chatId: string, turnId: string) => Outcome, file = defaultFile(),
): SentTurn[] {
  return sentTurns(file).filter((t) => {
    if (t.chatId !== chatId || t.cancelledAt) return false;
    const o = outcome(t.chatId, t.turnId);
    return o.state === "running" || (o.state === "done" && (o.doneAt ?? 0) >= floor);
  }).sort((a, b) => a.at - b.at);
}

/** GET /api/sent-turns?since=<ms>&client=<own id>: everyone else's messages, each with how it stands, and any
 *  withdrawn since, whoever sent it (another client may have withdrawn it). Without `client` (/api/web-turns,
 *  app v1330) only the web's, and nothing withdrawn. */
export function handleSentTurns(
  req: IncomingMessage, res: ServerResponse, json: Json,
  outcome: (chatId: string, turnId: string, host: string) => Outcome, file = defaultFile(),
): void {
  const q = new URL(req.url || "", "http://x").searchParams;
  const since = Number(q.get("since")) || 0;
  const own = cleanClient(q.get("client"));
  const host = String(req.headers.host || "127.0.0.1:9009");
  const turns = sentTurns(file)
    .filter((t) => (own
      ? (t.cancelledAt ? t.cancelledAt > since : t.at > since && t.client !== own)
      : t.web && !t.cancelledAt && t.at > since))
    .sort((a, b) => a.at - b.at)
    .map(({ client: _client, web: _web, cancelledAt, ...t }) => ({
      ...t, ...(cancelledAt ? { state: "cancelled" as const } : outcome(t.chatId, t.turnId, host)),
    }));
  json(res, 200, { turns });
}
