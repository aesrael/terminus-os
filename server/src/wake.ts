/** GET /api/wake — one device-level stream that tells a listener something is ready, so it can notify. The
 *  phone holds it open from a small foreground service over the tailnet (so it works with the app closed); an
 *  open web app holds it too (?client=web, plus &location=1 when that browser shares its position). A phone
 *  names itself with ?id= (the id it sends messages under). Nothing
 *  goes through a third-party push service.
 *
 *  Events:
 *    `done`  {chatId, turnId, preview, failed}  a reply the person sent for finished (or failed)
 *    `inbox` {job, chat?, at, kind?}           a delivery landed; the phone pulls /api/inbox as usual
 *    `turns`  {}                               a message was accepted or withdrawn: pull /api/sent-turns
 *    `location` {id}                           send a location fix to POST /api/location/reply (location.ts);
 *                                              goes to the phone, or only to sharing browsers
 *  Heartbeat `: ping` every WAKE_BEAT_MS keeps NAT and the phone's stall timer happy. */
import type { IncomingMessage, ServerResponse } from "node:http";

export const WAKE_BEAT_MS = 90_000;
const PREVIEW_CHARS = 160;

export type WakeKind = "phone" | "web";
type Client = { kind: WakeKind; locates: boolean; id: string };
const clients = new Map<ServerResponse, Client>();

const count = (match: (c: Client) => boolean): number => [...clients.values()].filter(match).length;
/** Connected phones. A browser tab is never counted as the phone. */
export function wakeClientCount(): number {
  return count((c) => c.kind === "phone");
}
/** Open browser tabs that share their position. */
export function wakeBrowserLocators(): number {
  return count((c) => c.locates);
}

function send(event: string, data: unknown, to: (c: Client) => boolean = () => true): void {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, client] of [...clients]) {
    if (!to(client)) continue;
    try {
      res.write(line);
    } catch {
      clients.delete(res);
    }
  }
}

/** Pure: the notification line for a finished reply (first words, whitespace folded). */
export function wakePreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARS);
}

/** A reply the person sent for has settled. Cancelled turns never call this. */
export function wakeDone(chatId: string, turnId: string, text: string, error?: string): void {
  if (!clients.size) return;
  send("done", { chatId, turnId, preview: wakePreview(error ? "" : text), failed: Boolean(error) });
}

/** A delivery landed in the inbox. Content stays in /api/inbox; the phone pulls it. */
export function wakeInbox(entry: { job: string; chat?: string; at: number; kind?: string }): void {
  if (!clients.size) return;
  send("inbox", { job: entry.job, ...(entry.chat ? { chat: entry.chat } : {}), at: entry.at, ...(entry.kind ? { kind: entry.kind } : {}) });
}

/** A message was accepted or withdrawn; phones pull other clients' (sent-turns.ts). `sender` is the client that
 *  sent it, which has nothing to pull. */
export function wakeTurns(sender = ""): void {
  send("turns", {}, (c) => c.kind === "phone" && (!sender || c.id !== sender));
}

/** Ask for a fresh location fix; the answer comes on POST /api/location/reply with the same id. */
export function wakeLocation(id: string, kind: WakeKind = "phone"): void {
  send("location", { id }, (c) => (kind === "phone" ? c.kind === "phone" : c.locates));
}

export function handleWake(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });
  res.write(`: hello ${Date.now()}\n\n`);
  const q = new URL(req.url || "", "http://x").searchParams;
  const web = q.get("client") === "web";
  clients.set(res, { kind: web ? "web" : "phone", locates: web && q.get("location") === "1", id: q.get("id") ?? "" });
  const beat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      /* close below */
    }
  }, WAKE_BEAT_MS);
  beat.unref?.();
  const drop = (): void => {
    clearInterval(beat);
    clients.delete(res);
  };
  req.on("close", drop);
  res.on("error", drop);
}
