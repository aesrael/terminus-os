/** The last list this browser showed, so the app opens on it while the server is asked again. Titles and
 *  previews only; cleared on logout or when the login lapses. */
import type { Backend, InboxEntry, Session } from "./api.ts";

export interface Cached { backends?: { backends: Backend[]; defaultBackend: string }; sessions?: Session[]; inbox?: InboxEntry[] }
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const INBOX_CAP = 200;
const key = (k: keyof Cached) => `terminus.web.cache.${k}`;

export function cached<K extends keyof Cached>(k: K, store: Store = localStorage): Cached[K] | undefined {
  try { return (JSON.parse(store.getItem(key(k)) ?? "null") as Cached[K]) ?? undefined; } catch { return undefined; }
}

export function keep<K extends keyof Cached>(k: K, value: NonNullable<Cached[K]>, store: Store = localStorage): void {
  const trimmed = k === "inbox" ? (value as InboxEntry[]).slice(-INBOX_CAP) : value;
  try { store.setItem(key(k), JSON.stringify(trimmed)); } catch { /* full or blocked: next open just waits */ }
}

export function forget(store: Store = localStorage): void {
  for (const k of ["backends", "sessions", "inbox"] as const) store.removeItem(key(k));
}

/** One backend's fresh list in place of its old rows, newest first. */
export const withBackend = (list: Session[], backend: string, found: Session[]): Session[] =>
  [...list.filter((s) => s.backend !== backend), ...found].sort((a, b) => b.updatedAt - a.updatedAt);
