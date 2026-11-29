import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

test("a delivery's card survives the round trip through the inbox store", async () => {
  process.env.TERMINUS_DIR = mkdtempSync(join(tmpdir(), "inbox-card-"));
  const { appendInbox, handleInboxGet } = await import("./inbox.js");
  await appendInbox("demo", "Heads up", "Summary line.\n\n### Today\n- x", undefined, { card: { type: "briefing", icon: "bell", accent: "amber", bogus: 1 } });
  let out: { entries: Array<{ card?: unknown }> } = { entries: [] };
  await handleInboxGet({ url: "/api/inbox?job=demo&since=0" } as IncomingMessage, {} as ServerResponse, (_r, _s, body) => { out = body as typeof out; });
  assert.equal(out.entries.length, 1);
  assert.deepEqual(out.entries[0].card, { type: "briefing", title: "Heads up", icon: "bell", accent: "amber" });
});
