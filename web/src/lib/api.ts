import type { Done, HistoryRow } from "./turns.ts";
import type { Gallery } from "./recordings.ts";
import { labelled, type ActiveSession } from "./client.ts";

export interface Backend {
  id: string; label: string; shortLabel?: string; available: boolean; authenticated: boolean;
  capabilities?: { attachments?: boolean; interruptTurn?: boolean; sessionsList?: boolean; compact?: boolean; fork?: boolean; effort?: boolean; usage?: boolean };
}
export interface Session { id: string; title: string; updatedAt: number; backend: string; preview?: string; thumb?: string; chatId?: string }
/** A delivery's presentation (server cards.ts): the object, or its JSON string. Validated again in ui/list/rules.ts. */
export interface InboxCard { type?: string; list?: "top" | "row" | ""; title?: string; summary?: string; detail?: string; button?: string; accent?: string; icon?: string; hours?: number; priority?: "low" | "normal" | "high" }
export interface InboxEntry { job: string; title: string; body: string; at: number; chat?: string; kind?: string; card?: InboxCard | string }
export interface Model { id: string; label?: string; name?: string; provider?: string; deprecated?: boolean }
export interface OutFile { name: string; mime: string; dataBase64: string }
export interface ChatRequest {
  chatId: string; backend: string; text: string; turnId: string;
  sessionID?: string; title?: string; model?: string; effort?: string; nativeCommandName?: string; files?: OutFile[];
}
export interface Command { name: string; description?: string; skill?: boolean; available?: boolean }
export interface ContextInfo {
  backend?: string | null; model?: string | null; used: number; window?: number | null; compactAt?: number;
  input?: number; output?: number; cacheRead?: number; cacheWrite?: number; totalTokens?: number; costUsd?: number | null;
}
export interface Goal { chatId: string; objective: string; status: string; loop?: boolean; stuck?: number; continuations?: number }
export interface ListenEvent { type: "partial" | "final"; text: string }

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = (): void => {};
export const setUnauthorizedHandler = (fn: () => void): void => { onUnauthorized = fn; };

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: labelled(body === undefined ? {} : { "Content-Type": "application/json" }),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(body === undefined ? 30_000 : 120_000),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: unknown; message?: unknown };
  if (!res.ok) {
    if (res.status === 401 && path !== "/terminus-login") onUnauthorized();
    const msg = typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

const q = (o: Record<string, string>): string => new URLSearchParams(o).toString();

export const login = (token: string) => call<{ ok: boolean }>("/terminus-login", { token });
export const logout = () => call<{ ok: boolean }>("/terminus-logout", {});
export const backends = () => call<{ backends: Backend[]; defaultBackend: string }>("/api/backends");
export interface Defaults { defaultBackend: string; defaultModels: Record<string, string>; systemPrompt: string; serverDefault: string; compactAt: number; /** Days artifacts are kept; 0 = never deleted. Absent on an older server. */ artifactDays?: number; /** Who is on the server now. */ activeSessions?: ActiveSession[] }
export type DefaultsPatch = Partial<Pick<Defaults, "defaultBackend" | "defaultModels" | "systemPrompt" | "compactAt" | "artifactDays">>;
export const replyLocation = (fix: { id: string; lat: number; lng: number; accuracy: number; at: number }) => call<{ ok: boolean }>("/api/location/reply", fix);
export const defaults = () => call<Defaults>("/api/defaults");
export const saveDefaults = (patch: DefaultsPatch) => call<Omit<Defaults, "serverDefault"> & { validated?: boolean }>("/api/defaults", patch);
export const models = async (backend: string) => (await call<{ models?: Model[] }>(`/api/models?${q({ backend })}`)).models ?? [];
export const sessions = async (backend: string): Promise<Session[]> =>
  ((await call<{ sessions?: Omit<Session, "backend">[] }>(`/api/sessions?${q({ backend })}`)).sessions ?? []).map((s) => ({ ...s, backend }));
export const inbox = async (): Promise<InboxEntry[]> => (await call<{ entries?: InboxEntry[] }>("/api/inbox")).entries ?? [];
/** Rename a chat (POST /api/title). chatId is required for non-opencode backends. */
export const renameSession = (backend: string, sessionID: string, chatId: string, title: string) =>
  call<{ ok?: boolean }>("/api/title", { backend, sessionID, chatId, title });
/** Delete a chat on its backend (POST /api/session-delete). */
export const deleteSession = (backend: string, sessionID: string, chatId: string) =>
  call<{ ok?: boolean }>("/api/session-delete", { backend, sessionID, chatId });
export const gallery = () => call<Gallery>("/terminus");
/** How many rows a chat is first fetched with; the server's default. */
export const HISTORY_ROWS = 200;
/** A chat's newest rows and their version; `more` when the server holds older ones. `rows` is null when the
 *  server says the copy named by `etag` is current. */
export async function history(backend: string, sessionID: string, etag?: string, limit = HISTORY_ROWS): Promise<{ rows: HistoryRow[] | null; etag?: string; more?: boolean }> {
  const res = await fetch(`/api/history?${q({ backend, sessionID, view: "thread", ...(limit > HISTORY_ROWS ? { limit: String(limit) } : {}) })}`, {
    credentials: "same-origin", headers: labelled(etag ? { "If-None-Match": etag } : {}), signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 304) return { rows: null, etag };
  const data = (await res.json().catch(() => ({}))) as { messages?: HistoryRow[]; more?: boolean; error?: unknown; message?: unknown };
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    const msg = typeof data.message === "string" ? data.message : typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return { rows: data.messages ?? [], etag: res.headers.get("ETag") ?? undefined, more: !!data.more };
}
/** origin "web": the server hands the message on to the other clients. */
export const chat = (r: ChatRequest) => call<{ turnId?: string; sessionID?: string; steered?: boolean }>("/api/chat", { ...r, origin: "web" });
export const stop = (backend: string, sessionID: string, chatId: string) => call("/api/stop", { backend, sessionID, chatId });
export const steer = (backend: string, chatId: string, turnId: string) =>
  call<{ steered: boolean }>("/api/steer", { backend, chatId, turnId });
export const cancelQueued = (backend: string, chatId: string, turnId: string) =>
  call<{ cancelled?: boolean }>("/api/queued-cancel", { backend, chatId, turnId });
export const sync = (backend: string, chatId: string, sessionID: string) =>
  call<{ settled?: string[]; lost?: string[]; running?: string[]; waiting?: string[] }>(`/api/sync?${q({ backend, chatId, sessionID })}`);
export const turn = (backend: string, chatId: string, turnId: string) =>
  call<Partial<Done> & { status: "settled" | "running" | "unknown" }>(`/api/turn?${q({ backend, chatId, turnId })}`);
export const commands = async (backend: string) => (await call<{ commands?: Command[] }>(`/api/commands?${q({ backend })}`)).commands ?? [];
export const context = (chatId: string, model: string, totals = false) =>
  call<ContextInfo>(`/api/context?${q({ chatId, ...(model ? { model } : {}), ...(totals ? { totals: "1" } : {}) })}`);
export const compact = (backend: string, sessionID: string, chatId: string) => call<{ message?: string }>("/api/compact", { backend, sessionID, chatId });
/** A copy of the session with its history; `chatId` is the new chat's. */
export const fork = (backend: string, sessionID: string, chatId: string) =>
  backend === "opencode" ? call<{ sessionID: string }>("/api/fork", { sessionID }) : call<{ sessionID: string }>("/api/backend-fork", { backend, sessionID, chatId });
export const handoff = (body: { backend: string; sessionID: string; chatId: string; title: string; model: string; targetBackend: string }) =>
  call<{ packet: string }>("/api/handoff/context", body);
export const goal = async (chatId: string) => (await call<{ goal?: Goal | null }>(`/api/goals?${q({ chatId })}`)).goal ?? null;
export const goalArm = (chatId: string, objective: string, loop: boolean) => call<{ goal: Goal }>("/api/goals/arm", { chatId, objective, loop });
export const goalControl = (chatId: string, action: "pause" | "resume" | "remove") => call<{ goal?: Goal }>(`/api/goals/${action}`, { chatId });
/** Dictation on the host (server listen.ts): 16 kHz mono PCM up, the text heard since the last post back. */
export async function listen(id: string, pcm: Blob, stop = false): Promise<ListenEvent[]> {
  const res = await fetch(`/api/listen${stop ? "/stop" : ""}?${q({ id })}`, {
    method: "POST", credentials: "same-origin", headers: labelled({ "Content-Type": "application/octet-stream" }), body: pcm, signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as { events?: ListenEvent[]; error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error || `HTTP ${res.status}`);
  return data.events ?? [];
}
