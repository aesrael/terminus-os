import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  buildHandoffPacket, claudeHandoffSource, codexHandoffSource, codexRolloutFile, historyHandoffSource,
  opencodeHandoffSource, cleanUserText, type HandoffSource,
} from "./handoff.js";

const j = (o: unknown) => JSON.stringify(o);

test("claude: summary from the last compaction, tail after it, edited files", () => {
  const raw = [
    j({ type: "user", message: { content: "very old question" } }),
    j({ type: "system", subtype: "compact_boundary" }),
    j({ type: "user", isCompactSummary: true, message: { content: "This session is being continued from a previous conversation that ran out of context.\n\nSummary:\nOLD SUMMARY" } }),
    j({ type: "user", message: { content: "middle" } }),
    j({ type: "system", subtype: "compact_boundary" }),
    j({ type: "user", isCompactSummary: true, message: { content: "<system-reminder>\ntools used\n</system-reminder>\nThis session is being continued from a previous conversation.\n\nNEW SUMMARY\nIf you need specific details, read the full transcript at: /x.jsonl" } }),
    j({ type: "user", message: { content: "<agentbook>\nnudge\n</agentbook>\n\nfix the map" } }),
    j({ type: "assistant", message: { content: [{ type: "text", text: "On it." }, { type: "tool_use", name: "Edit", input: { file_path: "/a/Map.kt" } }] } }),
    j({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: "/a/new.ts" } }, { type: "text", text: "Done." }] } }),
    j({ type: "user", isSidechain: true, message: { content: "subagent chatter" } }),
  ].join("\n");
  const s = claudeHandoffSource(raw);
  assert.equal(s.summaryKind, "compacted");
  assert.equal(s.summary, "NEW SUMMARY");
  assert.deepEqual(s.tail, [{ role: "user", text: "fix the map" }, { role: "assistant", text: "On it.\n\nDone." }]);
  assert.deepEqual(s.files, ["/a/Map.kt", "/a/new.ts"]);
});

test("claude without compaction hands over the whole tail and no summary", () => {
  const s = claudeHandoffSource([j({ type: "user", message: { content: "hi" } }), j({ type: "assistant", message: { content: [{ type: "text", text: "hello" }] } })].join("\n"));
  assert.equal(s.summaryKind, "none");
  assert.equal(s.tail.length, 2);
});

test("codex: retained messages stand in for the encrypted summary; injected context is skipped", () => {
  const raw = [
    j({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "before compaction" }] } }),
    j({ type: "compacted", payload: { message: "", retained_context: {
      user_messages: [{ order: 2, text: "build the apk" }, { order: 0, text: "# AGENTS.md instructions for /x" }],
      assistant_messages: [{ order: 3, text: "Built v12." }],
    } } }),
    j({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } }),
    j({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "now ship it" }] } }),
    j({ type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: /r/a.kt\n@@\n*** Add File: /r/b.kt\n*** End Patch" } }),
    j({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Shipped." }] } }),
  ].join("\n");
  const s = codexHandoffSource(raw);
  assert.equal(s.summaryKind, "retained");
  assert.equal(s.summary, "User: build the apk\n\nCodex: Built v12.");
  assert.deepEqual(s.tail, [{ role: "user", text: "now ship it" }, { role: "assistant", text: "Shipped." }]);
  assert.deepEqual(s.files, ["/r/a.kt", "/r/b.kt"]);
});

test("codex with a readable summary uses it", () => {
  const s = codexHandoffSource(j({ type: "compacted", payload: { message: "PLAIN SUMMARY" } }));
  assert.equal(s.summaryKind, "compacted");
  assert.equal(s.summary, "PLAIN SUMMARY");
});

test("opencode: newest compaction summary, then later messages and edited files", () => {
  const rows = [
    { type: "assistant", time: { created: 5 }, text: "latest", content: [{ type: "tool", name: "edit", state: { input: { filePath: "/o/x.ts" } } }] },
    { type: "compaction", time: { created: 3 }, summary: "OC SUMMARY" },
    { type: "user", time: { created: 1 }, text: "ancient" },
    { type: "user", time: { created: 4 }, text: "after" },
  ];
  const s = opencodeHandoffSource(rows, ((m: { summary?: string }) => m.summary ?? "") as never, ((m: { text?: string }) => m.text ?? "") as never);
  assert.equal(s.summary, "OC SUMMARY");
  assert.deepEqual(s.tail.map((t) => t.text), ["after", "latest"]);
  assert.deepEqual(s.files, ["/o/x.ts"]);
});

test("injected wrappers never reach the packet as the user's words", () => {
  assert.equal(cleanUserText("<incognito>keep nothing</incognito>\n\nreal"), "real");
  assert.equal(cleanUserText("<terminus-handoff from=\"x\">old</terminus-handoff>\n\nnext"), "[earlier hand-off context]next");
  assert.equal(historyHandoffSource([{ role: "tool", text: "x" }, { role: "user", text: "q" }]).tail.length, 1);
});

test("packet stays inside the budget, keeps the newest turns, and says what it left out", () => {
  const tail = Array.from({ length: 60 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `message ${i} ` + "x".repeat(900) }));
  const source: HandoffSource = { summary: "S".repeat(50_000), summaryKind: "compacted", tail, files: ["/f1", "/f2"] };
  const { packet, stats } = buildHandoffPacket({ source, sourceBackend: "claude", targetBackend: "codex", title: "Map <work>", notes: "## decisions\n1. use OSRM", goal: "ship v13", budgetTokens: 4000 });
  assert.ok(packet.length <= 4000 * 4 + 400, `packet ${packet.length} chars`);
  assert.ok(packet.startsWith('<terminus-handoff from="Claude" chat="Map work">'));
  assert.ok(packet.endsWith("</terminus-handoff>"));
  assert.match(packet, /message 59 /, "newest message kept");
  assert.doesNotMatch(packet, /message 0 /, "oldest dropped first");
  assert.match(packet, /earlier messages? left out/);
  assert.match(packet, /## Goal\nship v13/);
  assert.match(packet, /use OSRM/);
  assert.match(packet, /- \/f2/);
  assert.match(packet, /Don't run tools/);
  assert.equal(stats.summaryKind, "compacted");
  assert.ok(stats.summaryTruncated);
  assert.ok(stats.tailOmitted > 0);
  assert.ok(stats.approxTokens <= 4100);
});

test("packet for an empty source says so instead of inventing context", () => {
  const { packet, stats } = buildHandoffPacket({ source: { summary: "", summaryKind: "none", tail: [], files: [] }, sourceBackend: "agy", targetBackend: "claude", title: "" });
  assert.match(packet, /no messages yet/);
  assert.equal(stats.tailMessages, 0);
});

test("codex rollout lookup finds the newest file for a thread id and rejects junk ids", () => {
  const root = mkdtempSync(join(tmpdir(), "ho-"));
  try {
    const id = "00000000-1111-7222-8333-444444444444";
    mkdirSync(join(root, "2026", "11", "02"), { recursive: true });
    writeFileSync(join(root, "2026", "11", "02", `rollout-2026-11-02T04-52-16-${id}.jsonl`), "{}");
    assert.ok(codexRolloutFile(id, root)?.endsWith(`${id}.jsonl`));
    assert.equal(codexRolloutFile("../../etc/passwd", root), null);
    assert.equal(codexRolloutFile("00000000-1111-7222-8333-999999999999", root), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
