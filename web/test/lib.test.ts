import { test } from "node:test";
import assert from "node:assert/strict";
import { sseParser } from "../src/lib/sse.ts";

test("events survive being split across chunks; heartbeats are dropped", () => {
  const got: string[][] = [];
  const feed = sseParser((e, d) => got.push([e, d]));
  for (const c of [": ping\n\nevent: del", "ta\ndata: {\"a\":", "1}\n", "\n: ping\n\n"]) feed(c);
  assert.deepEqual(got, [["delta", '{"a":1}']]);
});
