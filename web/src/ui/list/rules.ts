// The chat list's rules, as Android's ThreadUi.kt, ListCards.kt, RichCard.kt and SessionAdapter.kt draw them.
// Pure functions only: the list component decides what to render from these.
import type { InboxEntry } from "../../lib/api.ts";
import { CARD_ICONS } from "./icons.ts";

/** The wrapper the Android app puts around deliveries it quotes into a reply (DeliveryContext.kt). */
export const DELIVERED = "[Delivered in this chat by a scheduled job or alert";
const DELIVERED_END = "[end of delivered context]";
const CHAT_ID = /^[A-Za-z0-9_:-]{1,80}$/;
const HOUR = 3_600_000;
/** How many "top" cards may sit above the list (ListCards.MAX_TOP). */
export const MAX_TOP = 3;

/** Muted fills that keep white text readable in both themes (ListCards.color). */
export const ACCENTS: Record<string, string> = {
  sage: "#3F6B53", amber: "#8A6122", clay: "#8F4C37", blue: "#36618C", plum: "#624C7E", rose: "#8A4658", slate: "#4A5866",
};
const ACCENT_NAMES = new Set(Object.keys(ACCENTS));
const ICON_NAMES = new Set(Object.keys(CARD_ICONS));
/** Type → default icon and accent, so a sender can send just a type (RichCard.DEFAULTS). */
const TYPE_DEFAULTS = new Map<string, [icon: string, accent: string]>([
  ["briefing", ["bell", "amber"]], ["reminder", ["clock", "blue"]], ["followup", ["note", "sage"]],
  ["delivery", ["truck", "slate"]], ["travel", ["plane", "blue"]], ["notice", ["info", "slate"]],
  ["health", ["heart", "sage"]], ["alert", ["alert", "clay"]],
]);

/** Plain text from a card or message field: control characters and runs of spaces collapsed, length capped. */
export function clean(v: unknown, max: number): string {
  return (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** What a delivery asked the list to show. Validated like RichCard.parse: unknown values fall back. */
export interface CardSpec {
  type: string; title: string; summary: string; icon: string; accent: string;
  priority: "low" | "normal" | "high"; list: "top" | "row" | ""; hours: number; detail: string; button: string;
}

/** A card from an inbox entry: the object the server sends, or the JSON string of one. Null = an ordinary row. */
export function parseCard(raw: unknown): CardSpec | null {
  let o: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try { o = JSON.parse(raw); } catch { return null; }
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const c = o as Record<string, unknown>;
  const type = clean(c.type, 32).toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(type)) return null;
  const [defIcon, defAccent] = TYPE_DEFAULTS.get(type) ?? ["info", "slate"];
  const icon = clean(c.icon, 16).toLowerCase();
  const accent = clean(c.accent, 16).toLowerCase();
  const priority = clean(c.priority, 8).toLowerCase();
  const list = clean(c.list, 8).toLowerCase();
  const hours = Math.floor(Number(c.hours));
  return {
    type,
    title: clean(c.title, 60),
    summary: clean(c.summary, 220),
    icon: ICON_NAMES.has(icon) ? icon : defIcon,
    accent: ACCENT_NAMES.has(accent) ? accent : defAccent,
    priority: priority === "low" || priority === "high" ? priority : "normal",
    list: list === "top" || list === "row" ? list : "",
    hours: !Number.isFinite(hours) || hours < 1 ? 24 : Math.min(hours, 168),
    detail: clean(c.detail, 80),
    button: clean(c.button, 16),
  };
}

/** Quoted delivery context → the delivered text (its first item, without the wrapper). When nothing was
 *  delivered, the message the person typed after the wrapper; "" when there is neither. */
export function unwrapDelivered(text: string): string {
  if (!text.startsWith(DELIVERED)) return text;
  const close = text.indexOf("]");
  const rest = close < 0 ? "" : text.slice(close + 1);
  const end = rest.indexOf(DELIVERED_END);
  const delivered = (end < 0 ? rest : rest.slice(0, end)).split(/\n---\n/)[0].trim();
  const typed = end < 0 ? "" : rest.slice(end + DELIVERED_END.length).trim();
  return delivered || typed;
}

/** One line of display text: markdown marks and links dropped, wrapper unwrapped, capped; "" when nothing is left. */
export function plainLine(text: string, n: number): string {
  return unwrapDelivered(text)
    .replace(/```[\s\S]*?```/g, "code")
    .replace(/!?(?:\[([^\]]*)\])\([^)]*\)/g, "$1")
    .replace(/[#*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
}

/** A row's preview line: plainLine, or "no messages yet" when there is nothing to show. */
export function previewOf(text: string, n = 140): string {
  return plainLine(text, n) || "no messages yet";
}

/** A title that may carry the delivery wrapper: its first line of content, or "" when there is none. */
export function titleOf(text: string): string {
  return unwrapDelivered(text).split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

/** Where an inbox entry lands (ThreadUi.kt inboxTarget): a chat it names when that chat exists, else a thread.
 *  An event with no chat goes to Alerts; a reply with no chat has no row (it stays in the activity panel). */
export type Target = { chat: string } | { thread: string };
export function targetOf(e: InboxEntry, chatIds: ReadonlySet<string>): Target | null {
  const chat = e.chat && CHAT_ID.test(e.chat) && chatIds.has(e.chat) ? e.chat : "";
  if (e.kind === "event") return chat ? { chat } : { thread: "alerts" };
  if (chat) return { chat };
  if (e.kind === "reply") return null;
  return { thread: e.job === "alerts" || e.job === "system" ? "alerts" : `schedule:${e.job}` };
}

/** The key a target is seen under: the chat id, or the thread id. */
export const targetKey = (t: Target): string => ("chat" in t ? t.chat : t.thread);

export interface ThreadRow { thread: string; entries: InboxEntry[]; title: string; updatedAt: number; preview: string; card: CardSpec | null }

/** The slug a delivery is filed under (schedule.py slugify). */
const jobSlug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** A schedule thread's name: the delivery title its id was made from, else the id spelled out
 *  (ThreadUi.kt threadName). */
export function threadName(job: string, titles: string[] = []): string {
  // A title that is only the id again doesn't count.
  const own = titles.find((t) => t.trim() !== job && jobSlug(t) === job);
  if (own) return own.trim();
  const words = job.replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : job;
}

/** Schedule and alert rows: entries that have no chat to live in, grouped by thread (oldest first inside). */
export function threadRows(entries: InboxEntry[], chatIds: ReadonlySet<string>): ThreadRow[] {
  const groups = new Map<string, InboxEntry[]>();
  for (const e of entries) {
    const t = targetOf(e, chatIds);
    if (!t || !("thread" in t)) continue;
    groups.set(t.thread, [...(groups.get(t.thread) ?? []), e]);
  }
  return [...groups].map(([thread, items]) => {
    const last = items.at(-1)!;
    return { thread, entries: items, title: thread === "alerts" ? "Alerts" : threadName(last.job, items.map((e) => e.title).reverse()), updatedAt: last.at, preview: previewOf(last.title || last.body), card: parseCard(last.card) };
  });
}

/** Deliveries filed into chats that exist, grouped by chat id (oldest first inside). */
export function filedByChat(entries: InboxEntry[], chatIds: ReadonlySet<string>): Map<string, InboxEntry[]> {
  const out = new Map<string, InboxEntry[]>();
  for (const e of entries) {
    const t = targetOf(e, chatIds);
    if (!t || !("chat" in t)) continue;
    out.set(t.chat, [...(out.get(t.chat) ?? []), e]);
  }
  return out;
}

/** A row's card may stand out: its list position is set, it is unread, and it is younger than its hours.
 *  Entries from the future (clock skew of over a minute) do not. */
export function standsOut(c: CardSpec, at: number, now: number): boolean {
  return now - at <= c.hours * HOUR && at <= now + 60_000;
}

export interface CardCandidate { key: string; at: number; card: CardSpec; unread: boolean }

/** The "top" cards above the list: high priority first, then newest; at most MAX_TOP. */
export function topCards(cands: CardCandidate[], now: number): CardCandidate[] {
  return cands
    .filter((c) => c.unread && c.card.list === "top" && standsOut(c.card, c.at, now))
    .sort((a, b) => Number(b.card.priority === "high") - Number(a.card.priority === "high") || b.at - a.at)
    .slice(0, MAX_TOP);
}

/** The keys of rows that draw as cards in place (list "row"). */
export function rowCardKeys(cands: CardCandidate[], now: number): Set<string> {
  return new Set(cands.filter((c) => c.unread && c.card.list === "row" && standsOut(c.card, c.at, now)).map((c) => c.key));
}

/** How long a needs-you event keeps the banner (a browser hand-off or approval is dead in minutes). */
export function needsYouTtl(job: string): number {
  return job === "phone-browser" || job === "approvals" ? 10 * 60_000 : 24 * HOUR;
}

/** The reason an event shows: its title, else its first body line (ThreadUi.kt needsYouReason). */
export function needsYouReason(title: string, body: string): string {
  return plainLine(title.trim() || body.split("\n").map((l) => l.trim()).find(Boolean) || "", 80);
}

/** The newest needs-you event still waiting: not expired, and newer than its target's last read. */
export function needsYouOf(entries: InboxEntry[], chatIds: ReadonlySet<string>, seenAt: (key: string) => number, now: number): { entry: InboxEntry; target: Target } | null {
  let best: { entry: InboxEntry; target: Target } | null = null;
  for (const e of entries) {
    if (e.kind !== "event" || !needsYouReason(e.title, e.body)) continue;
    if (e.at + needsYouTtl(e.job) <= now) continue;
    const target = targetOf(e, chatIds);
    if (!target || e.at <= seenAt(targetKey(target))) continue;
    if (!best || e.at > best.entry.at) best = { entry: e, target };
  }
  return best;
}

/** "now", "5m ago", "2h ago", "3d ago" (ThreadUi.kt needsYouAge). */
export function ageOf(at: number, now: number): string {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}h ago`;
  return `${Math.floor(m / (60 * 24))}d ago`;
}
