import type { IncomingMessage, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { authorized, pbScopedAuthorized } from "./auth.js";

/** Below this a response goes out as it is: compressing saves too little. */
const GZIP_FROM = 8_000;

/** A body gzipped when it is big and the client takes it, with the headers that say so. Chat histories and
 *  rendered threads are hundreds of kilobytes of text, which is what a phone on a slow link waits for. */
export function packed(res: ServerResponse, body: string | Buffer): { body: string | Buffer; headers: Record<string, string> } {
  const accepts = String(res.req?.headers?.["accept-encoding"] ?? "");
  if (body.length < GZIP_FROM || !/\bgzip\b/.test(accepts)) return { body, headers: {} };
  return { body: gzipSync(body, { level: 5 }), headers: { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } };
}

export function json(res: ServerResponse, status: number, body: unknown) {
  const out = packed(res, JSON.stringify(body));
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": process.env.HEADLESS_ORIGIN || "null", ...out.headers });
  res.end(out.body);
}

export function requireAuth(req: IncomingMessage, res: ServerResponse): boolean {
  if (authorized(req) || pbScopedAuthorized(req)) return true;
  json(res, 401, { error: "unauthorized" });
  return false;
}

/** Capped JSON body reader for automation endpoints (DoS guard): these
 *  payloads are small control messages, never uploads. */
export async function readJsonBody(req: IncomingMessage, max = 200_000): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  let size = 0;
  const chunks: Buffer[] = [];
  try {
    for await (const c of req) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array);
      size += b.length;
      if (size > max) return { ok: false, status: 413, error: "body too large" };
      chunks.push(b);
    }
  } catch {
    return { ok: false, status: 400, error: "unreadable body" };
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, status: 400, error: "invalid json" };
    return { ok: true, value: v as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: "invalid json" };
  }
}
