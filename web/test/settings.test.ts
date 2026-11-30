import assert from "node:assert/strict";
import { test } from "node:test";
import { compactChoices, compactLabel, defaultsPatch, keepChoices, keepLabel, keepsLess } from "../src/lib/settings.ts";
import { resolveDark } from "../src/lib/theme.ts";

const saved = { defaultBackend: "claude", defaultModels: { claude: "opus", codex: "" }, systemPrompt: "be brief", serverDefault: "", compactAt: 0 };

test("saving sends only what changed", () => {
  assert.equal(defaultsPatch(saved, { backend: "claude", models: {}, prompt: "be brief" }), null);
  // Picking what is already set, including the unset default, is no change.
  assert.equal(defaultsPatch(saved, { backend: "claude", models: { claude: "opus", codex: "", grok: "" }, prompt: "be brief" }), null);
  assert.deepEqual(defaultsPatch(saved, { backend: "codex", models: {}, prompt: "be brief" }), { defaultBackend: "codex" });
  assert.deepEqual(defaultsPatch(saved, { backend: "claude", models: { claude: "", codex: "gpt" }, prompt: "be brief" }), { defaultModels: { claude: "", codex: "gpt" } });
});

test("instructions are sent when edited, including a deliberate clear", () => {
  assert.deepEqual(defaultsPatch(saved, { backend: "claude", models: {}, prompt: "" }), { systemPrompt: "" });
});

test("auto-compact choices keep a value set elsewhere", () => {
  assert.deepEqual(compactChoices(0), [0, 80000, 100000, 150000, 200000, 500000]);
  assert.deepEqual(compactChoices(120000), [0, 80000, 100000, 120000, 150000, 200000, 500000]);
  assert.equal(compactLabel(0), "Default");
  assert.equal(compactLabel(150000), "150k tokens");
  assert.equal(compactLabel(123456), "123456 tokens");
});

test("theme follows the system unless pinned", () => {
  assert.equal(resolveDark("system", true), true);
  assert.equal(resolveDark("system", false), false);
  assert.equal(resolveDark("light", true), false);
  assert.equal(resolveDark("dark", false), true);
});

test("retention choices, labels and what counts as keeping less", () => {
  assert.deepEqual(keepChoices(30).map(keepLabel), ["3 days", "7 days", "30 days", "90 days", "Never"]);
  assert.deepEqual(keepChoices(14), [3, 7, 14, 30, 90, 0]);
  assert.equal(keepsLess(30, 7), true);
  assert.equal(keepsLess(0, 90), true);
  assert.equal(keepsLess(7, 30), false);
  assert.equal(keepsLess(90, 0), false);
  assert.equal(keepsLess(0, 0), false);
});
