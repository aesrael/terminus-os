import { test } from "node:test";
import assert from "node:assert/strict";
import { addTurn, applyEvent, applyWaiting, emptyThread, failTurn, fromHistory, openTurns, restorePending, stopOpen, typedText, withEarlier, type Thread } from "../src/lib/turns.ts";

const ev = (t: Thread, event: string, data: object) => applyEvent(t, event, JSON.stringify(data), 5000);
const replies = (t: Thread) => t.msgs.filter((m) => m.role === "assistant");
const two = () => addTurn(addTurn(emptyThread(0), "a", "one", [], 1), "b", "two", [], 2);

test("done settles its own turn, out of order", () => {
  let t = ev(two(), "done", { turnId: "b", text: "B", at: 10 });
  assert.deepEqual(replies(t).map((m) => [m.turnId, m.state, m.text]), [["a", "live", ""], ["b", "done", "B"]]);
  t = ev(t, "done", { turnId: "a", text: "A", at: 11 });
  assert.equal(openTurns(t).length, 0);
  assert.equal(t.since, 11);
});

test("a duplicate or replayed done changes nothing", () => {
  const once = ev(two(), "done", { turnId: "a", text: "A", at: 10, messageID: "m1" });
  const again = ev(once, "done", { turnId: "a", text: "other", at: 10, messageID: "m1" });
  assert.deepEqual(again.msgs, once.msgs);
});

test("two turns answered by one message show the text once", () => {
  let t = ev(two(), "done", { turnId: "a", text: "both", messageID: "m1" });
  t = ev(t, "done", { turnId: "b", text: "both", messageID: "m1" });
  assert.deepEqual(replies(t).map((m) => [m.text, !!m.merged]), [["both", false], ["", true]]);
});

test("a delta without a turn id is dropped while two turns are open", () => {
  assert.equal(ev(two(), "delta", { delta: "x" }).msgs.map((m) => m.text).join(""), "onetwo");
  const one = addTurn(emptyThread(0), "a", "one", [], 1);
  assert.equal(replies(ev(one, "delta", { delta: "x" }))[0].text, "x");
});

test("deltas never reopen a settled turn", () => {
  const t = ev(ev(two(), "done", { turnId: "a", text: "A" }), "delta", { delta: "late", turnId: "a" });
  assert.equal(replies(t)[0].text, "A");
});

test("idle alone settles nothing", () => {
  assert.equal(openTurns(ev(two(), "idle", { sessionID: "s" })).length, 2);
});

test("a late done beats this page giving up, but not Stop", () => {
  const gaveUp = failTurn(two(), "a", "no result");
  assert.equal(replies(ev(gaveUp, "done", { turnId: "a", text: "A" }))[0].state, "done");
  assert.equal(replies(ev(stopOpen(two()), "done", { turnId: "a", text: "A" }))[0].state, "stopped");
});

test("a retry reuses the turn", () => {
  const t = addTurn(failTurn(two(), "a", "x"), "a", "one", [], 9);
  assert.equal(t.msgs.length, 4);
  assert.equal(openTurns(t).length, 2);
});

test("a reply from elsewhere is appended once; one already in history is not repeated", () => {
  const base = fromHistory([{ role: "assistant", text: "seen", ts: 1 }], 100);
  assert.equal(ev(base, "done", { turnId: "z", text: "seen" }).msgs.length, 1);
  const added = ev(base, "done", { turnId: "z", text: "new", messageID: "m" });
  assert.equal(added.msgs.length, 2);
  assert.equal(ev(added, "done", { turnId: "z", text: "new", messageID: "m" }).msgs.length, 2);
});

test("only the server's waiting list marks a turn as waiting", () => {
  const t = applyWaiting(two(), ["b"]);
  assert.deepEqual(replies(t).map((m) => m.state), ["live", "waiting"]);
});

test("reload: an unanswered turn comes back without a second copy of the message", () => {
  const rows = [{ role: "user", text: "hi", ts: 1_000_000 }];
  const t = restorePending(fromHistory(rows, 2_000_000), [{ turnId: "a", text: "hi", files: [], at: 1_000_000 }]);
  assert.equal(t.msgs.filter((m) => m.role === "user").length, 1);
  assert.equal(openTurns(t).length, 1);
  assert.equal(t.since, 1_000_000);
});

test("reload: an answered turn is dropped", () => {
  const rows = [{ role: "user", text: "hi", ts: 1_000_000 }, { role: "assistant", text: "yo", ts: 1_000_001 }];
  const t = restorePending(fromHistory(rows, 2_000_000), [{ turnId: "a", text: "hi", files: [], at: 1_000_000 }]);
  assert.equal(t.msgs.length, 2);
});

test("malformed frames are ignored", () => {
  const t = two();
  assert.equal(applyEvent(t, "done", "{not json", 1), t);
  assert.equal(applyEvent(t, "mystery", "{}", 1), t);
});

test("history shows what was typed, without the seed or the send-time stamp", () => {
  assert.equal(typedText("[28 Nov, 05:31] hi"), "hi");
  assert.equal(typedText("Today is Saturday.\nApp rules.\n\n[28 Nov, 05:31] hi\n\nmore"), "hi\n\nmore");
  assert.equal(typedText("see this log\n\n[28 Nov, 05:31] boot"), "see this log\n\n[28 Nov, 05:31] boot");
});

test("reload: two unanswered turns each get their placeholder under their own message", () => {
  const rows = [{ role: "user", text: "one", ts: 1_000_000 }, { role: "user", text: "two", ts: 1_000_001 }];
  const t = restorePending(fromHistory(rows, 2_000_000), [
    { turnId: "a", text: "one", files: [], at: 1_000_000 }, { turnId: "b", text: "two", files: [], at: 1_000_001 },
  ]);
  assert.deepEqual(t.msgs.map((m) => m.turnId ?? m.text), ["one", "a", "two", "b"]);
});

test("a message from another client appears with a reply on the way, and its done settles it", () => {
  const msg = { turnId: "p1", text: "from the phone", files: [], at: 100, client: "phone-1" };
  let t = ev(emptyThread(500), "message", msg);
  assert.deepEqual(t.msgs.map((m) => [m.role, m.turnId, m.text, !!m.foreign]), [["user", "p1", "from the phone", true], ["assistant", "p1", "", true]]);
  assert.equal(ev(t, "message", msg).msgs.length, 2);
  t = ev(t, "delta", { delta: "hi", turnId: "p1" });
  t = ev(t, "done", { turnId: "p1", text: "hi there", at: 120 });
  assert.deepEqual(replies(t).map((m) => [m.state, m.text]), [["done", "hi there"]]);
});

test("a page ignores its own message coming back, and one the history already answers", () => {
  const own = two();
  assert.equal(ev(own, "message", { turnId: "a", text: "one", at: 1 }).msgs.length, own.msgs.length);
  const read = fromHistory([{ role: "user", text: "asked", ts: 1000 }, { role: "assistant", text: "answered", ts: 1001 }], 2000);
  assert.equal(ev(read, "message", { turnId: "x", text: "asked", at: 1000 }).msgs.length, 2);
});

test("a withdrawn message goes; one already answered stays", () => {
  const t = ev(emptyThread(0), "message", { turnId: "q", text: "later", at: 5 });
  assert.deepEqual(ev(t, "message", { turnId: "q", cancelled: true }).msgs, []);
  const done = ev(t, "done", { turnId: "q", text: "yes", at: 9 });
  assert.equal(ev(done, "message", { turnId: "q", cancelled: true }).msgs.length, 2);
});

test("another client's turn with no result loses only its placeholder", () => {
  const t = failTurn(ev(emptyThread(0), "message", { turnId: "p", text: "gone", at: 5 }), "p", "No result");
  assert.deepEqual(t.msgs.map((m) => m.role), ["user"]);
});

const history = (from: number, to: number) => fromHistory(Array.from({ length: to - from }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `row ${from + i}`, ts: from + i })), 0);

test("older rows go in front of what the page holds, turns still open untouched", () => {
  const held = addTurn(history(4, 8), "n", "new one", [], 50);
  const t = withEarlier(held, history(0, 8), "400")!;
  assert.deepEqual(t.msgs.map((m) => m.text), ["row 0", "row 1", "row 2", "row 3", "row 4", "row 5", "row 6", "row 7", "new one", ""]);
  assert.equal(openTurns(t).length, 1);
  assert.equal(new Set(t.msgs.map((m) => m.key)).size, t.msgs.length);
  assert.equal(withEarlier(t, history(0, 8), "600")!.msgs.length, t.msgs.length);
});

test("older rows that can't be lined up ask for a fresh load", () => {
  assert.equal(withEarlier(history(4, 8), history(20, 30), "400"), null);
  assert.equal(withEarlier(emptyThread(0), history(0, 4), "400"), null);
});
