/** The web app (web/, built to web/dist) served at the root, on the same origin as the API: `/` is the app,
 *  `/assets/…` and a few root files (icon, manifest) are its files. Everything else at the root stays the
 *  server's (/terminus gallery and artifact links, /api, /share…). Old /app links redirect.
 *
 *  Public on purpose: these are static files with no data in them. Every API call the page makes needs the login
 *  cookie that POST /terminus-login sets. The policy below stops a reply rendered in the page from loading or
 *  calling anything outside this server. */
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { repoRoot } from "./paths.js";
import { packed } from "./http.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
};

export const WEB_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "media-src 'self' blob:", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Pure: the file under `root` a request path names, or null when it isn't an app path or would leave the root.
 *  App paths: `/` (and /index.html), anything under /assets/, and single root files with an extension. */
export function webAppFile(root: string, reqPath: string): string | null {
  let rel: string;
  if (reqPath === "/" || reqPath === "/index.html") rel = "index.html";
  else if (reqPath.startsWith("/assets/") || /^\/[A-Za-z0-9._-]+\.[A-Za-z0-9]+$/.test(reqPath)) rel = reqPath.slice(1);
  else return null;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (rel.includes("\0")) return null;
  // An /assets/ path must stay inside assets/; a root file inside the build folder.
  const base = resolve(root, rel.startsWith("assets/") ? "assets" : ".");
  const file = resolve(resolve(root), rel);
  return file.startsWith(base + sep) ? file : null;
}

/** Pure: where an old /app link lives now (null = not an old link). */
export function oldAppRedirect(reqPath: string): string | null {
  if (reqPath === "/app" || reqPath === "/app/") return "/";
  return reqPath.startsWith("/app/") ? reqPath.slice("/app".length) : null;
}

/** Answers app requests. Returns false for everything else, including root files the app doesn't have
 *  (so the server's own root paths still answer) and `/` when the app isn't built (the gallery redirect). */
export async function handleWebApp(
  req: IncomingMessage,
  res: ServerResponse,
  reqPath: string,
  root = join(repoRoot(), "web", "dist"),
): Promise<boolean> {
  if ((reqPath === "/terminus-logout" || reqPath === "/app/logout") && req.method === "POST") {
    res.writeHead(200, {
      "Content-Type": "application/json", "Cache-Control": "no-store",
      "Set-Cookie": "headless-token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0",
    });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const moved = oldAppRedirect(reqPath);
  if (moved) {
    res.writeHead(301, { Location: moved, "Cache-Control": "no-store" });
    res.end();
    return true;
  }
  const file = webAppFile(root, reqPath);
  if (!file) return false;
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    // Only a missing hashed asset is the app's own 404; a missing index or root file lets the server answer.
    if (!reqPath.startsWith("/assets/")) return false;
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("not found");
    return true;
  }
  const type = extname(file).toLowerCase();
  const out = /^\.(html|js|css|json|svg|ttf|webmanifest)$/.test(type) ? packed(res, body) : { body, headers: {} };
  res.writeHead(200, {
    ...out.headers,
    "Content-Type": TYPES[type] ?? "application/octet-stream",
    // Vite names files under assets/ by content hash.
    "Cache-Control": reqPath.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store",
    "Content-Security-Policy": WEB_CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(req.method === "HEAD" ? undefined : out.body);
  return true;
}
