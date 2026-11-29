import assert from "node:assert/strict";
import { test } from "node:test";
import { inQuiet, parseQuiet, replyNotice, wakeUrl } from "../src/lib/alerts.ts";

test("the live link opens only for what is switched on", () => {
  assert.equal(wakeUrl(false, false), null);
  assert.equal(wakeUrl(true, false), "/api/wake?client=web");
  assert.equal(wakeUrl(false, true), "/api/wake?client=web&location=1");
});

test("a reply notice names the chat and never shows a failed reply's text", () => {
  assert.deepEqual(replyNotice({ chatId: "c", turnId: "t", preview: "Done.", failed: false }, "Garden", "#/c/claude/1"), { title: "Garden", body: "Done.", tag: "done:t", hash: "#/c/claude/1" });
  assert.equal(replyNotice({ chatId: "c", turnId: "t", preview: "", failed: true }, "", "").title, "Reply failed");
});

test("quiet hours are off until set, and may cross midnight", () => {
  const hours = (kept: string | null) => Array.from({ length: 24 }, (_, h) => h).filter((h) => inQuiet(h, parseQuiet(kept)));
  assert.deepEqual(hours(null), []);
  assert.deepEqual(hours("nonsense"), []);
  assert.deepEqual(hours("22-6"), [0, 1, 2, 3, 4, 5, 22, 23]);
  assert.deepEqual(hours("13-15"), [13, 14]);
});
