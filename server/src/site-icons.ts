/** Site icons for the chat's browser cards, fetched by the Mac from the site itself and cached, so neither the
 *  phone nor a third-party favicon service learns which sites a session visited (only the site, once).
 *
 *  GET /terminus/_icons/<host>  (master or link token, like map tiles)
 *  Tries https://<host>/favicon.ico, then the <link rel=icon> on the home page. Public hostnames only: IP
 *  literals, localhost and single-label names are refused so this can't be pointed at the LAN.
 *  Cache: .run/site-icons/<host>, kept 30 days; a miss is remembered for a day (empty file). */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { runDir } from "./paths.js";

const UA = "terminus-personal-icons/1.0 (single-user, cached)";
const KEEP_MS = 30 * 24 * 3600_000;
const MISS_MS = 24 * 3600_000;
const MAX_ICON = 200_000;
const MAX_PAGE = 300_000;

let cacheDir = join(runDir(), "site-icons");
export function _setIconDir(d: string): void { cacheDir = d; }

/** Pure: the host from a request path, or null unless it is a public DNS name. */
export function iconHostOf(path: string): string | null {
  const m = /^\/terminus\/_icons\/([a-z0-9.-]{3,253})$/i.exec(path);
  if (!m) return null;
  return publicHost(m[1]);
}

/** Pure: the lowercased name when it looks like a public DNS host, else null. */
export function publicHost(name: string): string | null {
  const h = name.toLowerCase().replace(/\.$/, "");
  if (h.length < 3 || h.length > 253) return null;
  const labels = h.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // IPv4 literal
  if (/(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(h)) return null;
  return h;
}

/** Pure: the best icon href in a page's <head>, resolved against the page URL. Prefers apple-touch-icon
 *  (large, raster), then any rel containing "icon". Null when the page declares none. */
export function iconHrefIn(html: string, pageUrl: string): string | null {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  let best: { href: string; score: number } | null = null;
  for (const tag of links) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    if (!/\bicon\b/.test(rel) && !rel.includes("apple-touch-icon")) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? /\bhref\s*=\s*([^\s>]+)/i.exec(tag)?.[1];
    if (!href || href.startsWith("data:")) continue;
    const score = rel.includes("apple-touch-icon") ? 3 : /\bsvg\b/i.test(tag) ? 1 : 2;
    if (!best || score > best.score) best = { href, score };
  }
  if (!best) return null;
  try {
    const u = new URL(best.href, pageUrl);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch { return null; }
}

/** Pure: an image content type for the bytes, from the header when it says image/*, else by sniffing. */
export function iconType(header: string | null, body: Buffer): string | null {
  const h = (header ?? "").split(";")[0].trim().toLowerCase();
  if (h.startsWith("image/")) return h;
  if (body.length >= 4 && body[0] === 0x89 && body[1] === 0x50) return "image/png";
  if (body.length >= 4 && body[0] === 0 && body[1] === 0 && body[2] === 1 && body[3] === 0) return "image/x-icon";
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8) return "image/jpeg";
  if (body.length >= 4 && body.subarray(0, 4).toString() === "GIF8") return "image/gif";
  if (/^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(body.subarray(0, 300).toString())) return "image/svg+xml";
  return null;
}

async function get(url: string, max: number): Promise<{ type: string | null; body: Buffer } | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    // A redirect may not land somewhere private either.
    try { if (!publicHost(new URL(r.url).hostname)) return null; } catch { return null; }
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length === 0 || body.length > max) return null;
    return { type: r.headers.get("content-type"), body };
  } catch { return null; }
}

async function fetchIcon(host: string): Promise<{ type: string; body: Buffer } | null> {
  const ico = await get(`https://${host}/favicon.ico`, MAX_ICON);
  if (ico) { const t = iconType(ico.type, ico.body); if (t) return { type: t, body: ico.body }; }
  const page = await get(`https://${host}/`, MAX_PAGE);
  if (!page) return null;
  const href = iconHrefIn(page.body.toString("utf8"), `https://${host}/`);
  if (!href) return null;
  const img = await get(href, MAX_ICON);
  if (!img) return null;
  const t = iconType(img.type, img.body);
  return t ? { type: t, body: img.body } : null;
}

/** An SVG icon is a document: the CSP keeps any script in it inert even if the URL is opened directly. */
function headers(type: string): Record<string, string> {
  return { "Content-Type": type, "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" };
}

const inflight = new Map<string, Promise<{ type: string; body: Buffer } | null>>();

export async function handleIcon(path: string, res: ServerResponse): Promise<void> {
  const host = iconHostOf(path);
  if (!host) { res.writeHead(404); res.end(); return; }
  const file = join(cacheDir, host);
  const meta = join(cacheDir, `${host}.type`);
  try {
    const st = statSync(file);
    const age = Date.now() - st.mtimeMs;
    if (st.size === 0 && age < MISS_MS) { res.writeHead(404); res.end(); return; }
    if (st.size > 0 && age < KEEP_MS) {
      const type = readFileSync(meta, "utf8").trim() || "image/x-icon";
      res.writeHead(200, headers(type));
      res.end(readFileSync(file));
      return;
    }
  } catch { /* not cached */ }
  let p = inflight.get(host);
  if (!p) { p = fetchIcon(host).finally(() => inflight.delete(host)); inflight.set(host, p); }
  const got = await p;
  try {
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    writeFileSync(file, got ? got.body : Buffer.alloc(0));
    if (got) writeFileSync(meta, got.type);
  } catch { /* serve anyway */ }
  if (!got) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, headers(got.type));
  res.end(got.body);
}
