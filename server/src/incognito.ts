/** Incognito chats (the app's "Incognito" new-chat option): the app deletes the chat, here and on the backend,
 *  when Terminus closes. While it lives, every turn carries this note so the agent keeps nothing of it. A
 *  per-turn note (not a seed) survives compaction and works the same on every backend. */
export const INCOGNITO_NOTE =
  "<incognito>This is an incognito chat: it is deleted when Terminus closes. Do not write anything from it to the " +
  "notebook, agentbook, memory files, schedules, inbox or logbook, and do not save files outside /tmp. Answer normally " +
  "otherwise.</incognito>";

/** Pure: the turn text as sent to the backend. Native slash commands go through untouched. */
export function incognitoText(text: string, incognito: boolean, nativeCommand: boolean): string {
  if (!incognito || nativeCommand || text.startsWith("<incognito>")) return text;
  return `${INCOGNITO_NOTE}\n\n${text}`;
}
