/** Browser-side memory: which chat id this browser uses for a session, and turns still waiting for a reply, so
 *  a reload doesn't lose them. Nothing secret: the login lives in an HttpOnly cookie. */
export interface PendingTurn { turnId: string; text: string; files: string[]; at: number }

const read = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the page still works, it just forgets on reload */
  }
};

export const randomId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

const CHATS = "terminus.chats";

export function chatIdFor(backend: string, sessionID: string): string {
  const known = read<Record<string, string>>(CHATS, {})[`${backend}/${sessionID}`];
  return known ?? `web-${backend}-${sessionID.replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 80);
}

export function rememberChat(backend: string, sessionID: string, chatId: string): void {
  write(CHATS, { ...read<Record<string, string>>(CHATS, {}), [`${backend}/${sessionID}`]: chatId });
}

/** Per chat: the model picked here, and a title for sessions the backend lists without one. */
export interface ChatMeta { model?: string; effort?: string; title?: string; draft?: string }
const META = "terminus.meta";
export const chatMeta = (chatId: string): ChatMeta => read<Record<string, ChatMeta>>(META, {})[chatId] ?? {};
export function saveChatMeta(chatId: string, patch: ChatMeta): void {
  const all = read<Record<string, ChatMeta>>(META, {});
  write(META, { ...all, [chatId]: { ...all[chatId], ...patch } });
}

export const pendingTurns = (chatId: string): PendingTurn[] => read<PendingTurn[]>(`terminus.pending.${chatId}`, []);

export function savePending(chatId: string, turns: PendingTurn[]): void {
  if (turns.length) write(`terminus.pending.${chatId}`, turns);
  else localStorage.removeItem(`terminus.pending.${chatId}`);
}

/** Chats kept at the top of this browser's list. */
export const pins = (): string[] => read<string[]>("terminus.pins", []);
export const togglePin = (chatId: string): void => {
  const all = pins();
  write("terminus.pins", all.includes(chatId) ? all.filter((c) => c !== chatId) : [...all, chatId]);
};
