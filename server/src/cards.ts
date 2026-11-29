/** Rich cards: optional presentation metadata a structured sender (scheduled job, notebook follow-up, agent
 *  notice, health check…) attaches to an inbox delivery. The message body stays ordinary markdown that every
 *  backend, export and sync reads as text; the card only tells the app how to draw it. Unknown or unsafe
 *  values are dropped here, and the app re-validates against the same allowlists (RichCard.kt).
 *
 *  { type, title?, summary?, icon?, accent?, priority?, actions?, list?, hours?, detail?, button? }
 *   type     short slug: briefing, reminder, followup, delivery, travel, notice, health, alert, …
 *   icon     one of ICONS (the app draws its own line icons; defaults by type)
 *   accent   one of ACCENTS (muted tones; defaults by type)
 *   priority low | normal | high (display weight only; push priority stays the entry's own `priority`)
 *   actions  ≤ 3 of {label, url} (https:// or terminus://) or {label, prompt} (prefills the composer)
 *   list     how the delivery stands out in the chat list until read: "top" (card above the list) or "row"
 *            (the chat's row drawn as a card, in place); anything else = an ordinary row
 *   hours    1..168, how long it may stand out (app default 24)
 *   detail   the card's small second line (app default: section counts)
 *   button   the list card's button label */

export const ICONS = ["bell", "calendar", "check", "alert", "info", "clock", "note", "sparkle", "truck", "plane", "heart", "sun", "shield", "link"] as const;
export const ACCENTS = ["slate", "sage", "amber", "clay", "blue", "plum", "rose"] as const;
export type CardPriority = "low" | "normal" | "high";
export interface CardAction { label: string; url?: string; prompt?: string }
export interface Card {
  type: string;
  title?: string;
  summary?: string;
  icon?: string;
  accent?: string;
  priority?: CardPriority;
  actions?: CardAction[];
  list?: "top" | "row";
  hours?: number;
  detail?: string;
  button?: string;
}

const str = (v: unknown, max: number): string =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Pure: a sanitized card, or undefined when there is no usable one. `fallbackTitle` fills a missing title. */
export function cleanCard(v: unknown, fallbackTitle = ""): Card | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const type = str(o.type, 32).toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(type)) return undefined;
  const card: Card = { type };
  const title = str(o.title, 60) || str(fallbackTitle, 60);
  if (title) card.title = title;
  const summary = str(o.summary, 220);
  if (summary) card.summary = summary;
  const icon = str(o.icon, 16).toLowerCase();
  if ((ICONS as readonly string[]).includes(icon)) card.icon = icon;
  const accent = str(o.accent, 16).toLowerCase();
  if ((ACCENTS as readonly string[]).includes(accent)) card.accent = accent;
  const pr = str(o.priority, 8).toLowerCase();
  if (pr === "low" || pr === "normal" || pr === "high") card.priority = pr;
  if (Array.isArray(o.actions)) {
    const acts: CardAction[] = [];
    for (const a of o.actions.slice(0, 3)) {
      if (!a || typeof a !== "object") continue;
      const r = a as Record<string, unknown>;
      const label = str(r.label, 30);
      if (!label) continue;
      const url = str(r.url, 500);
      const prompt = str(r.prompt, 300);
      if (url && /^(https:\/\/|terminus:\/\/)/i.test(url)) acts.push({ label, url });
      else if (prompt) acts.push({ label, prompt });
    }
    if (acts.length) card.actions = acts;
  }
  const list = str(o.list, 8).toLowerCase();
  if (list === "top" || list === "row") card.list = list;
  if (typeof o.hours === "number" && Number.isFinite(o.hours) && o.hours >= 1) card.hours = Math.min(168, Math.floor(o.hours));
  const detail = str(o.detail, 80);
  if (detail) card.detail = detail;
  const button = str(o.button, 16);
  if (button) card.button = button;
  return card;
}
