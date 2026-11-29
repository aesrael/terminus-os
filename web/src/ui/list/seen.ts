// Unread state for the chat list. Each chat or thread remembers when it was last read; anything that was
// already there on the first load counts as read, so a new browser does not light up the whole list.
const BASELINE = "terminus.web.seenBaseline";
const keyOf = (id: string) => `terminus.web.seen.${id}`;

type SeenStore = Pick<Storage, "getItem" | "setItem">;

/** The first-load baseline: stored once (at `now` on the first visit), then kept. */
export function baselineOf(store: SeenStore, now: number): number {
  const v = Number(store.getItem(BASELINE));
  if (v > 0) return v;
  store.setItem(BASELINE, String(now));
  return now;
}

/** When `id` was last read. Items never opened fall back to the baseline. */
export function seenAt(store: SeenStore, id: string, baseline: number): number {
  const v = store.getItem(keyOf(id));
  return v === null ? baseline : Number(v) || 0;
}

/** Mark `id` read as of `at` (its updatedAt); an `at` just below updatedAt marks it unread again. */
export function markSeen(store: SeenStore, id: string, at: number): void {
  store.setItem(keyOf(id), String(at));
}
