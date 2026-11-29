import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delegateTranscriptPath, handleDelegateTranscript } from "./delegate-transcript.js";

test("delegate transcript path validates ids before joining", () => {
  assert.equal(delegateTranscriptPath("dlg-20261128-101112-1234", "/home/x"), "/home/x/.config/terminus/delegate/dlg-20261128-101112-1234/transcript.json");
  for (const id of ["../etc/passwd", "dlg-20261128-101112-123", "dlg-20261128-101112-1234/x"]) assert.equal(delegateTranscriptPath(id), null);
});

test("delegate transcript handler is no-store and returns only valid known transcripts", () => {
  const home = mkdtempSync(join(tmpdir(), "delegate-transcript-"));
  const id = "dlg-20261128-101112-1234";
  const path = delegateTranscriptPath(id, home)!;
  mkdirSync(join(home, ".config/terminus/delegate", id), { recursive: true });
  writeFileSync(path, JSON.stringify({ id, status: "running", steps: [] }));
  const calls: Array<[number, unknown]> = [];
  const headers: Record<string, string> = {};
  const res = { setHeader: (k: string, v: string) => { headers[k] = v; } } as any;
  const json = (_res: unknown, status: number, value: unknown) => { calls.push([status, value]); };
  handleDelegateTranscript(res, id, json as any, home);
  handleDelegateTranscript(res, "bad", json as any, home);
  handleDelegateTranscript(res, "dlg-20261128-101113-1234", json as any, home);
  assert.equal(headers["Cache-Control"], "no-store");
  assert.deepEqual(calls.map(([status]) => status), [200, 404, 404]);
  assert.equal((calls[0][1] as any).id, id);
  rmSync(home, { recursive: true, force: true });
});
