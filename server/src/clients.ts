/** Who is talking to the server. Every client labels its requests with X-Terminus-Client
 *  (`type=web; version=…; id=…; name=…`; a stream that can't set headers puts the same text in ?terminusClient=).
 *  Sessions are one per id, kept in .run/clients.json. The client chooses the label, so it never decides access. */
import type { IncomingMessage } from "node:http";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runDir } from "./paths.js";

export const CLIENT_HEADER = "x-terminus-client";
export const CLIENT_QUERY = "terminusClient";
/** A session is active while a request of its is open, and this long after. */
export const ACTIVE_MS = 5 * 60_000;
const KEEP_MS = 30 * 24 * 3600_000;
export const SESSION_CAP = 100;
/** How stale the file's lastSeen may get before a request writes it again. */
const SAVE_EVERY_MS = 60_000;
const SAVE_DELAY_MS = 1_000;

export interface ClientInfo { type: string; version: string; id: string; name: string }
export interface ClientSession extends ClientInfo { firstSeen: string; lastSeen: string }

const FIELDS: Record<keyof ClientInfo, RegExp> = {
  type: /^[a-z]{1,16}$/,
  version: /^[A-Za-z0-9._-]{1,32}$/,
  id: /^[A-Za-z0-9_-]{6,64}$/,
  name: /^[A-Za-z0-9 ._()+-]{1,48}$/,
};

/** Pure: a label's fields. Unknown or malformed ones are dropped; without a type it isn't a label. */
export function parseClient(raw: unknown): ClientInfo | null {
  if (typeof raw !== "string" || !raw || raw.length > 300) return null;
  const out: ClientInfo = { type: "", version: "", id: "", name: "" };
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim() as keyof ClientInfo;
    const value = part.slice(eq + 1).trim();
    if (Object.hasOwn(FIELDS, key) && FIELDS[key].test(value)) out[key] = value;
  }
  return out.type ? out : null;
}

export function clientOf(req: IncomingMessage): ClientInfo | null {
  const header = req.headers[CLIENT_HEADER];
  if (typeof header === "string") return parseClient(header);
  if (!req.url?.includes(CLIENT_QUERY)) return null;
  try {
    return parseClient(new URL(req.url, "http://x").searchParams.get(CLIENT_QUERY));
  } catch {
    return null;
  }
}

export class ClientSessions {
  private held: Map<string, ClientSession> | null = null;
  private open = new Map<string, number>();
  private written = new Map<string, number>();
  private saving: NodeJS.Timeout | null = null;
  private ticking: NodeJS.Timeout | null = null;
  private last: Promise<void> = Promise.resolve();

  constructor(private readonly file: () => string) {}

  private all(): Map<string, ClientSession> {
    if (this.held) return this.held;
    this.held = new Map();
    try {
      const raw = JSON.parse(readFileSync(this.file(), "utf8")) as { sessions?: ClientSession[] };
      for (const s of raw.sessions ?? []) if (s && FIELDS.id.test(s.id) && Date.parse(s.lastSeen)) this.held.set(s.id, s);
    } catch { /* none saved yet */ }
    return this.held;
  }

  /** A request from a client began; call the result when its response closes. A label without an id can't be
   *  told apart from another, so it is not kept. */
  begin(info: ClientInfo, now = Date.now()): (at?: number) => void {
    if (!info.id) return () => {};
    this.touch(info, now);
    this.open.set(info.id, (this.open.get(info.id) ?? 0) + 1);
    // A stream held open for hours stays current without further requests.
    this.ticking ??= setInterval(() => this.refresh(), SAVE_EVERY_MS).unref();
    let closed = false;
    return (at = Date.now()) => {
      if (closed) return;
      closed = true;
      const left = (this.open.get(info.id) ?? 1) - 1;
      if (left > 0) this.open.set(info.id, left);
      else this.open.delete(info.id);
      const s = this.all().get(info.id);
      if (s) this.touch(s, at);
    };
  }

  private touch(info: ClientInfo, now: number): void {
    const sessions = this.all();
    const was = sessions.get(info.id);
    const next: ClientSession = {
      id: info.id, type: info.type, name: info.name || was?.name || "", version: info.version || was?.version || "",
      firstSeen: was?.firstSeen ?? new Date(now).toISOString(), lastSeen: new Date(now).toISOString(),
    };
    sessions.set(info.id, next);
    const changed = !was || was.type !== next.type || was.name !== next.name || was.version !== next.version;
    if (changed || now - (this.written.get(info.id) ?? 0) >= SAVE_EVERY_MS) this.saveSoon();
  }

  private refresh(now = Date.now()): void {
    for (const id of this.open.keys()) {
      const s = this.all().get(id);
      if (s) this.touch(s, now);
    }
  }

  /** Sessions with a request open or seen in the last few minutes, newest first. */
  active(now = Date.now()): ClientSession[] {
    return [...this.all().values()]
      .filter((s) => this.open.has(s.id) || now - Date.parse(s.lastSeen) < ACTIVE_MS)
      .sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
  }

  /** Written after the fact and off the request: a response never waits for the disk. */
  private saveSoon(): void {
    this.saving ??= setTimeout(() => void this.flush(), SAVE_DELAY_MS).unref();
  }

  flush(now = Date.now()): Promise<void> {
    if (this.saving) clearTimeout(this.saving);
    this.saving = null;
    const sessions = this.all();
    const kept = [...sessions.values()]
      .filter((s) => this.open.has(s.id) || now - Date.parse(s.lastSeen) < KEEP_MS)
      .sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen))
      .slice(0, SESSION_CAP);
    this.held = new Map(kept.map((s) => [s.id, s]));
    this.written = new Map(kept.map((s) => [s.id, Date.parse(s.lastSeen)]));
    const text = `${JSON.stringify({ sessions: kept }, null, 2)}\n`;
    const file = this.file();
    // One write at a time, so an older one can't land on a newer.
    this.last = this.last.then(async () => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(`${file}.tmp`, text, { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    }).catch(() => { /* the list is a convenience; requests never fail for it */ });
    return this.last;
  }
}

export const clientSessions = new ClientSessions(() => join(runDir(), "clients.json"));
