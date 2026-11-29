/** The web app's thread renderer: the Android app's own Kotlin (ChatMarkdown), kept running as a child JVM.
 *  tools/build-webrender.sh packages it into .run/webrender; one JSON request per line in, one reply per line out. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { gunzipSync } from "node:zlib";
import type { json as Json, readJsonBody as ReadJsonBody } from "./http.js";
import { runDir } from "./paths.js";

const MAX_BODY = 4_000_000;
const IDLE_MS = 15 * 60_000;
/** The first reply waits for the JVM to start. */
const TIMEOUT_MS = 20_000;
const OPS = new Set(["thread", "worker"]);

export const renderDir = () => process.env.TERMINUS_WEBRENDER_DIR
  || join(runDir(), "webrender");

export interface Launch { command: string; args: string[]; stamp: string }

/** How to start the packaged renderer, or null when it hasn't been built. `stamp` changes with each build. */
export function launchFrom(dir: string): Launch | null {
  try {
    const java = readFileSync(join(dir, "java"), "utf8").trim();
    const jars = readdirSync(dir).filter((f) => f.endsWith(".jar")).sort().map((f) => join(dir, f));
    if (!java || !jars.length) return null;
    const at = statSync(join(dir, "java"));
    return {
      command: java,
      args: ["-Xmx256m", "-XX:+UseSerialGC", "-Dfile.encoding=UTF-8", "-cp", jars.join(":"), "com.terminus.rec.WebRender", join(dir, "assets")],
      stamp: `${at.ino}:${at.mtimeMs}`,
    };
  } catch {
    return null;
  }
}

type Reply = Record<string, unknown> & { id?: number; ok?: boolean; error?: string };

export class Renderer {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stamp = "";
  private next = 0;
  private waiting = new Map<number, { done: (r: Reply) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }>();
  private idle: NodeJS.Timeout | null = null;

  constructor(private launch: () => Launch | null, private timeoutMs = TIMEOUT_MS) {}

  call(request: Record<string, unknown>): Promise<Reply> {
    const how = this.launch();
    if (!how) return Promise.reject(new Error("renderer not built: run tools/build-webrender.sh"));
    if (this.child && how.stamp !== this.stamp) this.stop(new Error("renderer rebuilt"));
    const child = this.child ?? this.start(how);
    const id = ++this.next;
    this.rest();
    return new Promise<Reply>((done, fail) => {
      // A request that never comes back means the process is stuck: replace it.
      const timer = setTimeout(() => this.stop(new Error("renderer timed out")), this.timeoutMs);
      this.waiting.set(id, { done, fail, timer });
      child.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
    });
  }

  stop(why = new Error("renderer stopped")): void {
    const child = this.child;
    this.child = null;
    if (this.idle) clearTimeout(this.idle);
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.fail(why); }
    this.waiting.clear();
    child?.kill("SIGKILL");
  }

  private start(how: Launch): ChildProcessWithoutNullStreams {
    const child = spawn(how.command, how.args, { stdio: "pipe" });
    this.child = child;
    this.stamp = how.stamp;
    const gone = (message: string) => { if (this.child === child) this.stop(new Error(message)); };
    child.on("error", (e) => gone(`renderer failed to start: ${e.message}`));
    child.on("exit", (code) => gone(`renderer exited (${code})`));
    child.stdin.on("error", () => gone("renderer pipe closed"));
    child.stderr.resume();
    createInterface({ input: child.stdout }).on("line", (line) => {
      let reply: Reply;
      try { reply = JSON.parse(line) as Reply; } catch { return; }
      const w = this.waiting.get(reply.id ?? -1);
      if (!w) return;
      this.waiting.delete(reply.id!);
      clearTimeout(w.timer);
      w.done(reply);
    });
    return child;
  }

  private rest(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref();
  }
}

const renderer = new Renderer(() => launchFrom(renderDir()));

/** The page the rendered thread is shown in. It needs its own policy: the phone's page uses inline scripts and
 *  handlers, which the app's policy (web-app.ts WEB_CSP) forbids, so they run only inside this frame.
 *  web/public/phone-bridge.js fills it and strips any handler the renderer didn't write. */
export const FRAME_CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' data: blob:", "connect-src 'self'",
  "object-src 'none'", "frame-src 'none'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'self'",
].join("; ");
const FRAME = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<base href="/assets/"><script src="/phone-bridge.js"></script></head><body></body></html>';

export function handleRenderFrame(res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": FRAME_CSP,
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  });
  res.end(FRAME);
}

/** The web app sends a long chat gzipped: a slow uplink is most of the wait to draw it. */
export async function readRenderBody(req: IncomingMessage, read: typeof ReadJsonBody): ReturnType<typeof ReadJsonBody> {
  if (req.headers["content-encoding"] !== "gzip") return read(req, MAX_BODY);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const c of req) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array);
      size += b.length;
      if (size > MAX_BODY) return { ok: false, status: 413, error: "body too large" };
      chunks.push(b);
    }
    const v: unknown = JSON.parse(gunzipSync(Buffer.concat(chunks), { maxOutputLength: MAX_BODY }).toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, status: 400, error: "invalid json" };
    return { ok: true, value: v as Record<string, unknown> };
  } catch (e) {
    return (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE"
      ? { ok: false, status: 413, error: "body too large" }
      : { ok: false, status: 400, error: "invalid body" };
  }
}

export async function handleRender(req: IncomingMessage, res: ServerResponse, json: typeof Json, read: typeof ReadJsonBody, engine = renderer): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const body = await readRenderBody(req, read);
  if (!body.ok) return json(res, body.status, { error: body.error });
  if (!OPS.has(String(body.value.op))) return json(res, 400, { error: "unknown op" });
  try {
    const { id: _id, ok, error, ...out } = await engine.call(body.value);
    if (!ok) return json(res, 422, { error: error || "render failed" });
    json(res, 200, out);
  } catch (e) {
    json(res, 503, { error: (e as Error).message });
  }
}
