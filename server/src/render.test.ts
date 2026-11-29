import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRAME_CSP, launchFrom, readRenderBody, renderDir, Renderer, type Launch } from "./render.js";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { readJsonBody } from "./http.js";

/** A stand-in renderer: echoes the op, ignores "hang", dies on "die". */
const SCRIPT = `require("readline").createInterface({input:process.stdin}).on("line",l=>{const r=JSON.parse(l);
if(r.op==="die")process.exit(3);if(r.op==="hang")return;console.log(JSON.stringify({id:r.id,ok:true,echo:r.op,pid:process.pid}))})`;
const fake = (stamp = "1"): Launch => ({ command: process.execPath, args: ["-e", SCRIPT], stamp });

test("one process answers many requests, matched by id", async () => {
  const r = new Renderer(() => fake());
  const [a, b] = await Promise.all([r.call({ op: "a" }), r.call({ op: "b" })]);
  assert.equal(a.echo, "a");
  assert.equal(b.echo, "b");
  assert.equal(a.pid, b.pid);
  r.stop();
});

test("a new build, a crash or a hang gets a fresh process", async () => {
  let stamp = "1";
  const r = new Renderer(() => fake(stamp), 1500);
  const first = await r.call({ op: "a" });
  stamp = "2";
  const second = await r.call({ op: "a" });
  assert.notEqual(first.pid, second.pid);
  await assert.rejects(r.call({ op: "die" }), /exited/);
  assert.equal((await r.call({ op: "a" })).ok, true);
  await assert.rejects(r.call({ op: "hang" }), /timed out/);
  assert.equal((await r.call({ op: "a" })).ok, true);
  r.stop();
});

test("an unbuilt renderer says how to build it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "webrender-"));
  assert.equal(launchFrom(dir), null);
  await assert.rejects(new Renderer(() => launchFrom(dir)).call({ op: "thread" }), /build-webrender/);
  rmSync(dir, { recursive: true, force: true });
});

test("the thread frame loads nothing from other sites and only the app may frame it", () => {
  assert.match(FRAME_CSP, /img-src 'self' data: blob:;/);
  assert.match(FRAME_CSP, /connect-src 'self';/);
  assert.match(FRAME_CSP, /frame-ancestors 'self'$/);
});

const built = launchFrom(process.env.TERMINUS_WEBRENDER_DIR || renderDir());
test("the packaged phone renderer draws a thread", { skip: !built || !existsSync(built.command) }, async () => {
  const r = new Renderer(() => built);
  const reply = await r.call({
    op: "thread", tz: "Europe/London", chatId: "c1",
    messages: [{ role: "assistant", text: "**done** [x](https://a.example/\"onclick=\"y)", ts: 1_793_610_000_000, turnId: "t", settled: true }],
  });
  assert.equal(reply.ok, true, String(reply.error));
  assert.match(String(reply.html), /class='row assistant has-reply-actions'/);
  assert.match(String(reply.html), /<b>done<\/b>/);
  assert.match(String(reply.html), /<div class='etime'>09:00<\/div>/);
  assert.doesNotMatch(String(reply.html), /" ?onclick="y/);
  r.stop();
});

test("a gzipped request is read like a plain one, and a bomb is refused", async () => {
  const req = (body: Buffer, gzip: boolean) => Object.assign(Readable.from([body]), { headers: gzip ? { "content-encoding": "gzip" } : {} }) as never;
  const value = { op: "thread", messages: [{ role: "user", text: "hi".repeat(5000) }] };
  const plain = await readRenderBody(req(Buffer.from(JSON.stringify(value)), false), readJsonBody);
  const packed = await readRenderBody(req(gzipSync(JSON.stringify(value)), true), readJsonBody);
  assert.deepEqual(packed, plain);
  assert.equal(packed.ok, true);
  const bomb = await readRenderBody(req(gzipSync(Buffer.alloc(5_000_000, 32)), true), readJsonBody);
  assert.deepEqual(bomb, { ok: false, status: 413, error: "body too large" });
  assert.equal((await readRenderBody(req(Buffer.from("nope"), true), readJsonBody)).ok, false);
});
