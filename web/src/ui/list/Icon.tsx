import { CARD_ICONS, NAV_ICONS } from "./icons.ts";

/** A 24×24 line icon (Android's drawables): stroke currentColor, width 2, round caps and joins, no fill.
 *  `card` picks the rich-card icon set (RichCard.kt). The markup is a constant from icons.ts, never user input. */
export function Icon({ name, size = 24, card = false }: { name: string; size?: number; card?: boolean }) {
  const table: Record<string, string> = card ? CARD_ICONS : NAV_ICONS;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: table[name] ?? "" }}
    />
  );
}
