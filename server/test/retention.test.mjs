/** The gallery retention setting: stored value, pruning, settings API input and the line agents are told. */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "retention-"));
process.env.TERMINUS_DIR = root;
process.env.MEDIA_DIR = join(root, "artifacts");
delete process.env.MEDIA_RETENTION_DAYS;

const { retentionDays, saveRetentionDays } = await import("../dist/retention.js");
const { pruneOld } = await import("../dist/media.js");
const { sanitizeDefaultsInput } = await import("../dist/opencode-proxy.js");
const { systemPromptBuiltin } = await import("../dist/system-prompt.js");

const stored = join(root, ".run", "retention.json");
const aged = (name, days) => {
  const path = join(root, "artifacts", "2026-01-01", name);
  mkdirSync(join(root, "artifacts", "2026-01-01"), { recursive: true });
  writeFileSync(path, "x");
  const at = new Date(Date.now() - days * 86_400_000);
  utimesSync(path, at, at);
  return path;
};

after(() => rmSync(root, { recursive: true, force: true }));

describe("artifact retention", () => {
  it("is 30 days until a choice is saved", () => {
    assert.equal(retentionDays(), 30);
    const keep = aged("recent.txt", 20);
    const gone = aged("old.txt", 40);
    return pruneOld().then(() => {
      assert.ok(existsSync(keep));
      assert.ok(!existsSync(gone));
    });
  });

  it("prunes by the saved choice", async () => {
    saveRetentionDays(3);
    assert.equal(retentionDays(), 3);
    const keep = aged("two.txt", 2);
    const gone = aged("five.txt", 5);
    await pruneOld();
    assert.ok(existsSync(keep));
    assert.ok(!existsSync(gone));
  });

  it("keeps everything when set to never", async () => {
    saveRetentionDays(0);
    const keep = aged("ancient.txt", 4000);
    await pruneOld();
    assert.ok(existsSync(keep));
  });

  it("deletes nothing when the saved choice can't be understood", () => {
    for (const bad of ["{", "{\"days\":-1}", "{\"days\":\"7\"}"]) {
      writeFileSync(stored, bad);
      assert.equal(retentionDays(), 0, bad);
    }
  });

  it("accepts only the offered choices from a client", () => {
    for (const days of [3, 7, 30, 90, 0]) assert.deepEqual(sanitizeDefaultsInput({ artifactDays: days }), { ok: true, value: { artifactDays: days } });
    for (const bad of [1, -1, 365, 7.5, "7", null]) assert.equal(sanitizeDefaultsInput({ artifactDays: bad }).ok, false, String(bad));
  });

  it("tells agents the current period", () => {
    mkdirSync(join(root, "skills", "artifacts"), { recursive: true });
    saveRetentionDays(90);
    assert.match(systemPromptBuiltin(), /pruned after 90 days/);
    saveRetentionDays(0);
    assert.match(systemPromptBuiltin(), /kept until deleted/);
    assert.doesNotMatch(systemPromptBuiltin(), /\{artifact-keep\}/);
  });
});
