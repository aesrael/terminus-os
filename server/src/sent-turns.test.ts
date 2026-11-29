import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelSentTurn, handleSentTurns, missedTurns, noteSentTurn, sentTurnOf, sentTurns, SENT_TURN_CAP, type Outcome } from "./sent-turns.js";

const body = { client: "phone-1234", chatId: "s-1", turnId: "t1", backend: "claude", text: "hello", title: "Garden" };
const tempFile = () => join(mkdtempSync(join(tmpdir(), "st-")), "sent-turns.json");

test("accepted sends from a named client are kept, never incognito or empty ones", () => {
  assert.equal(sentTurnOf({ ...body, client: undefined }, {}, 1), null);
  assert.equal(sentTurnOf({ ...body, client: "x y" }, {}, 1), null);
  assert.equal(sentTurnOf({ ...body, incognito: true }, {}, 1), null);
  assert.equal(sentTurnOf({ ...body, text: "  " }, {}, 1), null);
  const t = sentTurnOf({ ...body, files: [{ name: "a.png", dataBase64: "xx" }] }, { sessionID: "s1" }, 5)!;
  assert.deepEqual(t, { chatId: "s-1", turnId: "t1", backend: "claude", sessionID: "s1", title: "Garden", text: "hello", files: ["a.png"], at: 5, client: "phone-1234", web: false });
  assert.equal(sentTurnOf({ ...body, client: undefined, origin: "web" }, {}, 1)!.web, true);
});

test("deliveries the phone put in front of a message are left out", () => {
  const wrapped = "[Delivered in this chat by a scheduled job or alert since my last message. Context only.]\nreport\n[end of delivered context]\n\nwhat next?";
  assert.equal(sentTurnOf({ ...body, text: wrapped }, {}, 1)!.text, "what next?");
});

test("a client is handed everyone's messages but its own; an old app only the web's", () => {
  const file = tempFile();
  const now = Date.now();
  noteSentTurn(sentTurnOf(body, {}, now - 1000)!, file);
  noteSentTurn(sentTurnOf(body, { sessionID: "s2" }, now)!, file);
  noteSentTurn(sentTurnOf({ ...body, turnId: "t2", client: "web-abcdef", origin: "web" }, {}, now)!, file);
  assert.deepEqual(sentTurns(file).map((t) => [t.turnId, t.at, t.sessionID]), [["t1", now - 1000, "s2"], ["t2", now, ""]]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const list = (query: string) => {
    let out: { turns: Array<{ turnId: string; state: string; client?: string }> } | undefined;
    handleSentTurns({ url: `/api/sent-turns?${query}`, headers: {} } as never, {} as never, (_r, _s, b) => { out = b as typeof out; }, () => ({ state: "running" }), file);
    assert.ok(out!.turns.every((t) => t.client === undefined));
    return out!.turns.map((t) => [t.turnId, t.state]);
  };
  assert.deepEqual(list(`since=${now - 5000}&client=phone-1234`), [["t2", "running"]]);
  assert.deepEqual(list(`since=${now - 5000}&client=web-abcdef`), [["t1", "running"]]);
  assert.deepEqual(list(`since=${now - 5000}`), [["t2", "running"]]);
  assert.deepEqual(list(`since=${now}&client=phone-1234`), []);
  assert.equal(cancelSentTurn("s-1", "t2", file), true);
  assert.equal(cancelSentTurn("s-1", "nope", file), false);
  assert.deepEqual(list(`since=0&client=phone-1234`), [["t2", "cancelled"]]);
  assert.deepEqual(list(`since=0`), []);
  // A withdrawal reaches the sender too, and a cursor that had already passed the message.
  assert.equal(cancelSentTurn("s-1", "t1", file, now + 5000), true);
  assert.deepEqual(list(`since=${now + 1000}&client=phone-1234`), [["t1", "cancelled"]]);
});

test("a new stream is told of messages still running or answered since its floor", () => {
  const file = tempFile();
  const now = Date.now();
  for (const [turnId, at] of [["old", now - 3000], ["fresh", now - 2000], ["live", now - 1000], ["gone", now - 900], ["dead", now - 800]] as const) {
    noteSentTurn(sentTurnOf({ ...body, turnId }, {}, at)!, file);
  }
  noteSentTurn(sentTurnOf({ ...body, chatId: "s-2", turnId: "other" }, {}, now)!, file);
  cancelSentTurn("s-1", "gone", file);
  const how: Record<string, Outcome> = { old: { state: "done", doneAt: now - 2500 }, fresh: { state: "done", doneAt: now }, live: { state: "running" }, gone: { state: "running" }, dead: { state: "none" } };
  assert.deepEqual(missedTurns("s-1", now - 100, (_c, t) => how[t], file).map((t) => t.turnId), ["fresh", "live"]);
});

test("old and surplus turns are dropped", () => {
  const file = tempFile();
  const now = Date.now();
  noteSentTurn(sentTurnOf({ ...body, turnId: "old" }, {}, now - 8 * 24 * 3600_000)!, file);
  for (let i = 0; i < SENT_TURN_CAP + 5; i++) noteSentTurn(sentTurnOf({ ...body, turnId: `n${i}` }, {}, now)!, file);
  const kept = sentTurns(file);
  assert.equal(kept.length, SENT_TURN_CAP);
  assert.equal(kept[0].turnId, "n5");
});

test("the kept file is read once, and what is written survives a fresh read", async () => {
  const file = tempFile();
  noteSentTurn(sentTurnOf(body, {}, Date.now())!, file);
  assert.equal(JSON.parse((await import("node:fs")).readFileSync(file, "utf8")).length, 1);
});
