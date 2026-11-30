/** What this browser says about itself on every request to the server (server clients.ts). A label, never a
 *  credential. */
declare const __BUILD__: string | undefined;

export const CLIENT_HEADER = "X-Terminus-Client";
const KEY = "terminus.web.client";

/** Pure: "Chrome on Mac" and the like, from a user agent; "Browser" when it is none of the usual ones. */
export function browserName(ua: string): string {
  const browser = /Edg(A|iOS)?\//.test(ua) ? "Edge" : /(OPR|Opera)\//.test(ua) ? "Opera" : /SamsungBrowser\//.test(ua) ? "Samsung Internet"
    : /(Firefox|FxiOS)\//.test(ua) ? "Firefox" : /(Chrome|CriOS)\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

let id = "";
/** One per browser profile, so its visits count as one session. */
function clientId(): string {
  if (id) return id;
  const fresh = () => `web-${Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  try {
    id = localStorage.getItem(KEY) ?? "";
    if (!id) localStorage.setItem(KEY, (id = fresh()));
  } catch {
    id ||= fresh(); // storage refused: one per page load
  }
  return id;
}

let tag = "";
export function clientTag(): string {
  const build = typeof __BUILD__ === "string" ? `; version=${__BUILD__}` : "";
  return (tag ||= `type=web${build}; id=${clientId()}; name=${browserName(globalThis.navigator?.userAgent ?? "")}`);
}

/** A request's headers, labelled. */
export const labelled = (headers: Record<string, string> = {}): Record<string, string> => ({ ...headers, [CLIENT_HEADER]: clientTag() });

/** For a stream that can't set headers (EventSource): the label rides in the address. */
export const labelledUrl = (url: string): string => `${url}${url.includes("?") ? "&" : "?"}terminusClient=${encodeURIComponent(clientTag())}`;

export interface ActiveSession { type: string; name: string; version: string; lastSeen: string }
/** Pure: "Example Phone 3, Firefox on Linux ×2": who is on the server now, each name once. */
export function activeLine(sessions: ActiveSession[]): string {
  const count = new Map<string, number>();
  for (const s of sessions) {
    const name = s.name || (s.type === "android" ? "Phone" : s.type === "web" ? "Browser" : s.type);
    count.set(name, (count.get(name) ?? 0) + 1);
  }
  return [...count].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", ");
}
