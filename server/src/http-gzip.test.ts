import { test } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { packed } from "./http.js";

const res = (accept?: string) => ({ req: { headers: accept ? { "accept-encoding": accept } : {} } }) as unknown as ServerResponse;

test("big bodies are gzipped only for clients that take it", () => {
  const big = "x".repeat(20_000);
  const out = packed(res("gzip, br"), big);
  assert.equal(out.headers["Content-Encoding"], "gzip");
  assert.equal(gunzipSync(out.body as Buffer).toString(), big);
  assert.deepEqual(packed(res(), big), { body: big, headers: {} });
  assert.deepEqual(packed(res("gzip"), "small"), { body: "small", headers: {} });
});
