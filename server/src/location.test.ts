import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { _resetLocation, handleLocationGet, handleLocationReply, parseLocationReply } from "./location.js";
import { handleWake } from "./wake.js";
import { tileOf } from "./map-tiles.js";

test("parseLocationReply accepts a fix and an error, rejects junk", () => {
  const ok = parseLocationReply({ id: "a1b2c3d4e5f60718", lat: 48.8584, lng: 2.2945, accuracy: 12.6, at: 1_800_000_000_000 });
  assert.deepEqual(ok, { id: "a1b2c3d4e5f60718", reply: { lat: 48.8584, lng: 2.2945, accuracy: 13, at: 1_800_000_000_000 } });
  assert.deepEqual(parseLocationReply({ id: "a1b2c3d4e5f60718", error: "permission_needed" })?.reply, { error: "permission_needed" });
  assert.equal(parseLocationReply({ id: "../x", lat: 1, lng: 1 }), null);
  assert.equal(parseLocationReply({ id: "a1b2c3d4e5f60718", lat: 91, lng: 0 }), null);
  assert.equal(parseLocationReply({ id: "a1b2c3d4e5f60718", lat: "x", lng: 0 }), null);
});

test("tileOf bounds-checks tile paths", () => {
  assert.deepEqual(tileOf("/terminus/_tiles/15/16390/10896.png"), { z: 15, x: 16390, y: 10896 });
  assert.equal(tileOf("/terminus/_tiles/2/4/0.png"), null); // x out of range at z2
  assert.equal(tileOf("/terminus/_tiles/20/0/0.png"), null); // beyond max zoom
  assert.equal(tileOf("/terminus/_tiles/../../etc.png"), null);
});

/** A listener on /api/wake that answers every location request with `answer` (null = stays silent). */
function listener(url: string, answer: Record<string, unknown> | null) {
  const req = Object.assign(new EventEmitter(), { url });
  const res = Object.assign(new EventEmitter(), {
    writeHead() { return res; },
    write(s: string) {
      const id = /event: location\ndata: \{"id":"([a-f0-9]+)"\}/.exec(s)?.[1];
      if (id && answer) setImmediate(() => handleLocationReply({} as never, () => {}, { id, ...answer }));
      return true;
    },
  });
  handleWake(req as never, res as never);
  return () => req.emit("close");
}
async function locate(query = "", browserWaitMs = 50) {
  let got: { status: number; body: Record<string, unknown> } | undefined;
  await handleLocationGet({ url: `/api/location${query}` } as never, {} as never, (_r, status, body) => { got = { status, body: body as Record<string, unknown> }; }, browserWaitMs);
  return got!;
}

test("a sharing browser answers when there's no phone, and its fix is not remembered", async () => {
  _resetLocation();
  const close = listener("/api/wake?client=web&location=1", { lat: 51.5, lng: -0.1, accuracy: 40 });
  const a = await locate();
  assert.equal(a.status, 200);
  assert.equal(a.body.source, "browser");
  assert.equal(a.body.lat, 51.5);
  close();
  assert.deepEqual(await locate("?maxAge=600"), { status: 503, body: { error: "phone_unreachable" } });
});

test("the phone is preferred over a browser", async () => {
  _resetLocation();
  const closeBrowser = listener("/api/wake?client=web&location=1", { lat: 1, lng: 1 });
  const closePhone = listener("/api/wake", { lat: 2, lng: 2 });
  const a = await locate();
  assert.equal(a.body.lat, 2);
  assert.equal(a.body.source, undefined);
  closeBrowser(); closePhone();
});

test("a browser that can't get a fix leaves the others to answer; a silent one falls through", async () => {
  _resetLocation();
  const failing = listener("/api/wake?client=web&location=1", { error: "denied" });
  const working = listener("/api/wake?client=web&location=1", { lat: 3, lng: 3 });
  assert.equal((await locate()).body.lat, 3);
  working();
  assert.deepEqual(await locate(), { status: 503, body: { error: "phone_unreachable" } });
  failing();
});
