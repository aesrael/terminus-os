import test from "node:test";
import assert from "node:assert/strict";
import { heartbeatVerdict } from "./schedule-ticker.js";

const MIN = 60_000;
const now = 10_000_000_000;

test("a finished run is ok for 5 minutes, then stale", () => {
  assert.equal(heartbeatVerdict({ at: now - 4 * MIN, running: false, since: now - 4 * MIN }, now), "ok");
  assert.equal(heartbeatVerdict({ at: now - 6 * MIN, running: false, since: now - 6 * MIN }, now), "stale");
});

test("a long run is ok until 45 minutes, then stuck", () => {
  assert.equal(heartbeatVerdict({ at: now - 30 * MIN, running: true, since: now - 30 * MIN }, now), "ok");
  assert.equal(heartbeatVerdict({ at: now - 50 * MIN, running: true, since: now - 50 * MIN }, now), "stuck");
});

test("no heartbeat yet counts from server start", () => {
  assert.equal(heartbeatVerdict(null, now, now - 2 * MIN), "ok");
  assert.equal(heartbeatVerdict(null, now, now - 9 * MIN), "stale");
});
