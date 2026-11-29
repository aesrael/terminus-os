import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileVersion, readThread } from "./claude-history.js";
import { claudeThread } from "./claude-thread.js";

const summarize = () => "x";
const line = (role: "user" | "assistant", text: string, s: number) =>
  `${JSON.stringify({ type: role, timestamp: new Date(1_793_610_000_000 + s * 1000).toISOString(), message: { content: role === "user" ? text : [{ type: "text", text }] } })}\n`;

test("appended lines are picked up, a half-written one waits, a rewritten file starts over", async () => {
  const dir = mkdtempSync(join(tmpdir(), "history-"));
  const file = join(dir, "s.jsonl");
  let raw = line("user", "héllo ✓", 1) + line("assistant", "one", 2);
  writeFileSync(file, raw);
  // Pieces smaller than a line, so lines and characters straddle them.
  const read = () => readThread(file, summarize, 7);
  assert.deepEqual(await read(), claudeThread(raw, summarize));
  const first = fileVersion(file);

  const next = line("user", "two", 3);
  appendFileSync(file, next.slice(0, 20));
  assert.deepEqual(await read(), claudeThread(raw, summarize));
  appendFileSync(file, next.slice(20) + line("assistant", "three", 4));
  raw += next + line("assistant", "three", 4);
  const [a, b] = await Promise.all([read(), read()]);
  assert.deepEqual(a, claudeThread(raw, summarize));
  assert.deepEqual(b, a);
  assert.notEqual(fileVersion(file), first);

  // Same length or longer, different content: not mistaken for an append.
  const other = line("user", "new chat", 9) + "\n".repeat(raw.length);
  writeFileSync(file, other);
  assert.deepEqual((await read()).map((r) => r.text), ["new chat"]);

  assert.equal(fileVersion(join(dir, "none")), null);
  await assert.rejects(readThread(join(dir, "none"), summarize));
  rmSync(dir, { recursive: true, force: true });
});
