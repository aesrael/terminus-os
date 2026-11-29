/** Chats this browser has opened, kept in IndexedDB as the phone keeps its own: the last history with its
 *  ETag, and the page last drawn from it, shown at once next time while the server is asked again. Cleared on
 *  logout or when the login lapses. Every call is best effort: without storage a chat just loads as before. */
import type { HistoryRow } from "./turns.ts";

export interface Saved { rows?: HistoryRow[]; etag?: string; more?: boolean; html?: string; dark?: boolean }
type Record_ = Saved & { key: string; at: number };

const STORE = "chats";
const KEEP = 40;
let database: Promise<IDBDatabase> | null = null;

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function open(): Promise<IDBDatabase> {
  if (database) return database;
  const request = indexedDB.open("terminus", 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" }).createIndex("at", "at");
  database = done(request);
  database.catch(() => { database = null; });
  return database;
}

const store = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);

export async function loadChat(key: string): Promise<Saved | undefined> {
  try {
    return await done<Record_ | undefined>((await store("readonly")).get(key));
  } catch {
    return undefined;
  }
}

/** Adds to what is kept for a chat, and drops the chats used longest ago beyond the cap. */
export async function saveChat(key: string, patch: Saved, now = Date.now()): Promise<void> {
  try {
    const chats = await store("readwrite");
    const old = await done<Record_ | undefined>(chats.get(key));
    await done(chats.put({ ...old, ...patch, key, at: now }));
    const extra = (await done(chats.count())) - KEEP;
    if (extra > 0) for (const stale of await done(chats.index("at").getAllKeys(undefined, extra))) chats.delete(stale);
  } catch {
    /* full or blocked */
  }
}

/** One chat, or all of them. */
export async function forgetChats(key?: string): Promise<void> {
  try {
    const chats = await store("readwrite");
    await done(key ? chats.delete(key) : chats.clear());
  } catch {
    /* nothing kept */
  }
}
