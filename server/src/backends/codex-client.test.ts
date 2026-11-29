import test from "node:test";
import assert from "node:assert/strict";
import { CodexAdapter } from "./codex.js";
import type { CodexRpcClient } from "./codex-rpc.js";

function stub(opts: { failStart?: boolean } = {}) {
  const made: Array<{ closed: boolean; started: boolean }> = [];
  const factory = () => {
    const rec = { closed: false, started: false };
    made.push(rec);
    const rpc = {
      get started() { return rec.started; },
      async start() {
        await new Promise((r) => setTimeout(r, 20));
        if (opts.failStart) throw new Error("initialize timed out");
        rec.started = true;
      },
      onNotification() { return () => {}; },
      onRequest() {},
      onClose() { return () => {}; },
      async close() { rec.closed = true; rec.started = false; },
      async request() { return {}; },
    };
    return rpc as unknown as CodexRpcClient;
  };
  const adapter = new CodexAdapter(factory);
  const client = () => (adapter as unknown as { client(): Promise<CodexRpcClient> }).client();
  return { adapter, made, client };
}

test("concurrent callers share one app-server instead of each spawning one", async () => {
  const s = stub();
  try {
    const [a, b, c] = await Promise.all([s.client(), s.client(), s.client()]);
    assert.equal(s.made.length, 1, "one child for three racing callers");
    assert.equal(a, b);
    assert.equal(b, c);
    await s.client();
    assert.equal(s.made.length, 1, "a later call reuses the running child");
  } finally {
    await s.adapter.shutdown();
  }
});

test("a child that fails to start is closed, and the next call starts afresh", async () => {
  const s = stub({ failStart: true });
  try {
    await assert.rejects(s.client(), /initialize timed out/);
    assert.equal(s.made.length, 1);
    assert.equal(s.made[0].closed, true, "failed child is not left running");
    await assert.rejects(s.client());
    assert.equal(s.made.length, 2, "no stale in-flight start is reused after failure");
  } finally {
    await s.adapter.shutdown();
  }
});
