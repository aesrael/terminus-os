/** Appearance: follow the system, or pin light or dark (the phone's Theme setting). The choice is
 *  this browser's. The page is styled from <html data-theme>, so both stylesheets follow it. */
export type ThemePref = "system" | "light" | "dark";
const KEY = "terminus.web.theme";
const WINDOW = { light: "#ECE7DA", dark: "#1A1712" };

export const themePref = (): ThemePref => {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
};
export const resolveDark = (pref: ThemePref, systemDark: boolean): boolean => (pref === "system" ? systemDark : pref === "dark");
export const isDark = (): boolean => document.documentElement.dataset.theme === "dark";

function apply(): void {
  const dark = resolveDark(themePref(), matchMedia("(prefers-color-scheme: dark)").matches);
  const next = dark ? "dark" : "light";
  const changed = document.documentElement.dataset.theme !== next;
  document.documentElement.dataset.theme = next;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", WINDOW[next]);
  if (changed) dispatchEvent(new Event("terminus-theme"));
}

export function setThemePref(pref: ThemePref): void {
  if (pref === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, pref);
  apply();
  // Frames care about the choice even when the colours on screen stay the same.
  dispatchEvent(new Event("terminus-theme-pref"));
}

/** A pinned theme for a same-origin page in a frame. The server's pages style dark mode with a media
 *  query on the system setting, so its condition is switched on or off here; "system" restores it. */
export function themeFrame(doc: Document): void {
  const pref = themePref();
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      const query = rule as CSSMediaRule & { asWritten?: string };
      if (!query.media) continue;
      const written = (query.asWritten ??= query.media.mediaText);
      const scheme = /prefers-color-scheme:\s*(dark|light)/.exec(written)?.[1];
      if (scheme) query.media.mediaText = pref === "system" ? written : pref === scheme ? "all" : "not all";
      else walk(query.cssRules);
    }
  };
  for (const sheet of doc.styleSheets) {
    try { walk(sheet.cssRules); } catch { /* another origin's sheet */ }
  }
  doc.documentElement.style.colorScheme = pref === "system" ? "" : pref;
}

export function startTheme(): void {
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", apply);
  // Another tab changing the choice.
  addEventListener("storage", (e) => { if (e.key !== KEY) return; apply(); dispatchEvent(new Event("terminus-theme-pref")); });
  apply();
}
