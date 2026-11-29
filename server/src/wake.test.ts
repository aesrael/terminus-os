import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { handleWake, wakeDone, wakeInbox, wakeLocation, wakeTurns, wakePreview, wakeClientCount, wakeBrowserLocators } from "./wake.js";

function fakeClient(url = "/api/wake") {
  const req = Object.assign(new EventEmitter(), { url });
  const out: string[] = [];
  const res = Object.assign(new EventEmitter(), {
    writeHead() { return res; },
    write(s: string) { out.push(s); return true; },
  });
  handleWake(req as never, res as never);
  return { req, out };
}

test("wake stream sends done and inbox events to connected phones, nothing after close", () => {
  const c = fakeClient();
  assert.equal(wakeClientCount(), 1);
  wakeDone("chat-1", "t1", "Here is   the\nanswer");
  wakeInbox({ job: "morning-brief", at: 5, chat: "schedule:morning-brief" });
  const body = c.out.join("");
  assert.match(body, /event: done\ndata: \{"chatId":"chat-1","turnId":"t1","preview":"Here is the answer","failed":false\}/);
  assert.match(body, /event: inbox\ndata: \{"job":"morning-brief","chat":"schedule:morning-brief","at":5\}/);
  c.req.emit("close");
  assert.equal(wakeClientCount(), 0);
  const before = c.out.length;
  wakeDone("chat-1", "t2", "late");
  assert.equal(c.out.length, before);
});

test("a failed reply carries no text", () => {
  const c = fakeClient();
  wakeDone("chat-1", "t3", "partial secret text", "provider_error");
  assert.match(c.out.join(""), /"preview":"","failed":true/);
  c.req.emit("close");
});

test("wakePreview folds whitespace and caps length", () => {
  assert.equal(wakePreview("a\n\n b"), "a b");
  assert.equal(wakePreview("x".repeat(500)).length, 160);
});

test("a browser tab hears replies, is never counted as the phone, and is asked for location only when it shares", () => {
  const phone = fakeClient();
  const quiet = fakeClient("/api/wake?client=web");
  const sharing = fakeClient("/api/wake?client=web&location=1");
  assert.equal(wakeClientCount(), 1);
  assert.equal(wakeBrowserLocators(), 1);
  wakeDone("chat-1", "t9", "hi");
  for (const c of [phone, quiet, sharing]) assert.match(c.out.join(""), /event: done/);
  wakeLocation("0aaaaaaaa");
  wakeLocation("fbbbbbbbb", "web");
  assert.match(phone.out.join(""), /0aaaaaaaa/);
  assert.doesNotMatch(phone.out.join(""), /fbbbbbbbb/);
  assert.match(sharing.out.join(""), /fbbbbbbbb/);
  assert.doesNotMatch(sharing.out.join(""), /0aaaaaaaa/);
  assert.doesNotMatch(quiet.out.join(""), /event: location/);
  wakeTurns();
  assert.match(phone.out.join(""), /event: turns/);
  assert.doesNotMatch(quiet.out.join(""), /event: turns/);
  for (const c of [phone, quiet, sharing]) c.req.emit("close");
});

test("a phone isn't woken for its own send", () => {
  const sender = fakeClient("/api/wake?v=1&id=phone-aaaaaa");
  const other = fakeClient("/api/wake?v=1&id=phone-bbbbbb");
  wakeTurns("phone-aaaaaa");
  assert.doesNotMatch(sender.out.join(""), /event: turns/);
  assert.match(other.out.join(""), /event: turns/);
  wakeTurns();
  assert.match(sender.out.join(""), /event: turns/);
  sender.req.emit("close");
  other.req.emit("close");
});
