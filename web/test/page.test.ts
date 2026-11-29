import { test } from "node:test";
import assert from "node:assert/strict";
import { pageOf, withoutDelivered } from "../src/lib/page.ts";
import { addTurn, adoptRunning, oneReply, typedText, applyEvent, applyWaiting, emptyThread, failTurn, fromHistory, type Thread } from "../src/lib/turns.ts";

const ev = (t: Thread, event: string, data: object) => applyEvent(t, event, JSON.stringify(data), 5000);

test("a running turn is a placeholder with the shared activity box", () => {
  const t = ev(addTurn(emptyThread(0), "a", "go", [], 1), "step", { kind: "tool", label: "ls", detail: "", at: 2 });
  const p = pageOf(t);
  assert.deepEqual(p.messages.map((m) => [m.role, m.text, m.settled]), [["user", "go", undefined], ["assistant", "…", false]]);
  assert.equal(p.progress?.[0].label, "ls");
  assert.deepEqual(pageOf(applyWaiting(t, ["a"])).waiting, ["a"]);
});

test("a settled reply keeps its steps", () => {
  let t = ev(addTurn(emptyThread(0), "a", "go", [], 1), "step", { kind: "tool", label: "ls", detail: "", at: 2 });
  t = ev(t, "done", { turnId: "a", text: "ok", at: 3 });
  const reply = pageOf(t).messages[1];
  assert.equal(reply.settled, true);
  assert.equal(JSON.parse(reply.stepsJson!)[0].label, "ls");
});

test("a failed send marks the message, not a reply", () => {
  const p = pageOf(failTurn(addTurn(emptyThread(0), "a", "go", [], 1), "a", "offline"));
  assert.deepEqual(p.messages.map((m) => [m.role, m.sendFailed, m.failError]), [["user", true, "offline"]]);
});

test("deliveries land by time, once, and their wrapper never shows as typed text", () => {
  const wrapped = "[Delivered in this chat by a scheduled job or alert since my last message. It's context]\nBrief\n[end of delivered context]\n\nthanks";
  assert.equal(withoutDelivered(wrapped), "thanks");
  const t = fromHistory([{ role: "user", text: "hi", ts: 10 }, { role: "assistant", text: "yo", ts: 11 }, { role: "user", text: wrapped, ts: 30 }], 40);
  const p = pageOf(t, [
    { job: "brief", title: "Brief", body: "rain", at: 20, card: { type: "briefing" } },
    { job: "reply", title: "", body: "yo", at: 12, kind: "reply" },
  ]);
  assert.deepEqual(p.messages.map((m) => m.text), ["hi", "yo", "Brief\nrain", "thanks"]);
  assert.equal(p.messages[2].card, '{"type":"briefing"}');
});

test("harness notes in a transcript are not messages", () => {
  const t = fromHistory([{ role: "user", text: "<task-notification>\n<task-id>x</task-id>\n</task-notification>", ts: 1 }], 2);
  assert.deepEqual(pageOf(t).messages, []);
  assert.equal(withoutDelivered("<system-reminder>r</system-reminder>\nkeep <b>this</b>"), "keep <b>this</b>");
});

test("history steps, attachments and compactions reach the page", () => {
  const t = fromHistory([
    { role: "user", text: "look", ts: 1, files: ["/terminus/chat-attach/t-1/a b.jpg"] },
    { role: "compact", text: "", ts: 2 },
    { role: "assistant", text: "ok", ts: 3, steps: [{ kind: "tool", label: "run Bash", detail: "ls", at: 2 }] },
    { role: "error", text: "limit", ts: 4 },
  ], 9);
  const p = pageOf(t, [], "http://h:9009").messages;
  assert.deepEqual(p.map((m) => m.role), ["user", "compact", "assistant", "error"]);
  assert.equal(p[0].attachment, "http://h:9009/terminus/chat-attach/t-1/a%20b.jpg");
  assert.equal(JSON.parse(p[2].stepsJson!)[0].label, "run Bash");
});

test("opening a chat mid-reply shows it running, and done settles it", () => {
  const history = fromHistory([{ role: "user", text: "go", ts: 1 }, { role: "assistant", text: "Looking.", ts: 2, steps: [{ kind: "tool", label: "run Bash", detail: "ls", at: 2 }] }], 3);
  const t = adoptRunning(history, "r1", 3);
  const p = pageOf(t);
  assert.deepEqual(p.messages.map((m) => [m.text, m.settled]), [["go", undefined], ["…", false]]);
  assert.deepEqual(p.progress?.map((s) => s.label), ["run Bash", "Looking."]);
  const done = pageOf(ev(t, "done", { turnId: "r1", text: "All done.", at: 4 }));
  assert.deepEqual(done.messages.map((m) => m.text), ["go", "All done."]);
  assert.equal(adoptRunning(history, "", 3), history);
});

test("codex and opencode history reads as one reply per message, without the seeded instructions", () => {
  const rows = oneReply([
    { role: "user", text: "go", ts: 1 }, { role: "assistant", text: "Looking.", ts: 2 }, { role: "assistant", text: "Done.", ts: 3 }, { role: "user", text: "next", ts: 4 },
  ]);
  assert.deepEqual(rows.map((r) => [r.role, r.text, r.steps?.map((s) => s.label)]), [["user", "go", undefined], ["assistant", "Done.", ["Looking."]], ["user", "next", undefined]]);
  assert.equal(typedText("-------\n# System prompt:\nBe brief\n-----\n\n[04 Oct, 06:36] Restore it"), "Restore it");
  assert.equal(typedText("a note\n\n[04 Oct, 06:36] quoted"), "a note\n\n[04 Oct, 06:36] quoted");
});

test("rows above the ones drawn are counted, or said to exist when not yet fetched", () => {
  const t = fromHistory(Array.from({ length: 5 }, (_, i) => ({ role: "user", text: `m${i}`, ts: i + 1 })), 9);
  assert.deepEqual([pageOf(t, [], "", 3).hidden, pageOf(t, [], "", 3).messages.length], [2, 3]);
  assert.equal(pageOf(t, [], "", 10).hidden, undefined);
  assert.equal(pageOf(t, [], "", 10, true).hidden, -1);
  assert.equal(pageOf(t, [], "", 3, true).hidden, -1);
  assert.equal(pageOf(t, [], "", Infinity).messages.length, 5);
});
