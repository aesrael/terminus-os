import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanSessionPreview, readSessionPreview } from "./session-preview.js";

test("session preview chooses newest assistant text and skips meta and tools", () => {
  const dir = mkdtempSync(join(tmpdir(), "session-preview-"));
  try {
    const file = join(dir, "transcript.jsonl");
    writeFileSync(file, [
      JSON.stringify({ type: "user", message: { content: "Question" } }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "search" }] } }),
      JSON.stringify({ type: "assistant", isMeta: true, message: { content: "ignore" } }),
      JSON.stringify({ type: "assistant", message: { content: "**Useful** answer" } }),
    ].join("\n"));
    assert.equal(readSessionPreview(file), "Useful answer");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("session preview reads only the tail and falls back to user text", () => {
  const dir = mkdtempSync(join(tmpdir(), "session-preview-"));
  try {
    const file = join(dir, "transcript.jsonl");
    writeFileSync(file, `${"x".repeat(70_000)}\n${JSON.stringify({ type: "user", message: { content: "# hello *there*" } })}\n`);
    assert.equal(readSessionPreview(file), "hello there");
    const clipped = cleanSessionPreview("a ".repeat(100));
    assert.ok((clipped?.length ?? 0) <= 140);
    assert.ok(clipped?.endsWith("…"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("cleaner removes scheduled wrapper and system reminder blocks", () => {
  assert.equal(cleanSessionPreview("Hello <system-reminder>secret</system-reminder> world"), "Hello world");
  const sent = "[Delivered in this chat by a scheduled job or alert since my last message]\nBrief [a]\n[end of delivered context]\n\n[28 Sat, 20:51] thanks for file_name";
  assert.equal(cleanSessionPreview(sent), "thanks for file_name");
});
