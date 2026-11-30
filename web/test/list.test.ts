import { test } from "node:test";
import assert from "node:assert/strict";
import type { InboxEntry } from "../src/lib/api.ts";
import { ageOf, filedByChat, MAX_TOP, needsYouOf, parseCard, previewOf, rowCardKeys, targetOf, threadName, threadRows, titleOf, topCards, unwrapDelivered, type CardCandidate, type CardSpec } from "../src/ui/list/rules.ts";
import { baselineOf, markSeen, seenAt } from "../src/ui/list/seen.ts";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const entry = (over: Partial<InboxEntry> = {}): InboxEntry => ({ job: "morning", title: "Brief", body: "Body text", at: NOW - MIN, ...over });
const CHATS = new Set(["web-opencode-ses_a"]);

class MemStore {
  m = new Map<string, string>();
  getItem(k: string): string | null { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string): void { this.m.set(k, String(v)); }
}

test("a card keeps only allowlisted values and falls back to the type's defaults", () => {
  const c = parseCard({ type: "travel", icon: "nope", accent: "plum", list: "TOP", hours: 500, priority: "high", title: "Flight" });
  assert.ok(c);
  assert.equal(c.icon, "plane", "unknown icon falls back to the type default");
  assert.equal(c.accent, "plum");
  assert.equal(c.list, "top");
  assert.equal(c.hours, 168, "hours are capped at a week");
  assert.equal(c.priority, "high");
  assert.equal(parseCard({ type: "travel" })?.accent, "blue", "a type alone gets its default accent");
  assert.equal(parseCard({ type: "travel" })?.list, "", "no list means an ordinary row");
});

test("a card's hours default to a day, and list values outside top/row are ordinary", () => {
  assert.equal(parseCard({ type: "notice", hours: 0 })?.hours, 24);
  assert.equal(parseCard({ type: "notice", hours: "soon" })?.hours, 24);
  assert.equal(parseCard({ type: "notice", list: "middle" })?.list, "");
});

test("a card that is JSON text parses the same as the object; junk is not a card", () => {
  assert.equal(parseCard('{"type":"health","accent":"sage","list":"row"}')?.list, "row");
  assert.equal(parseCard("not json"), null);
  assert.equal(parseCard(""), null);
  assert.equal(parseCard({ type: "Bad Type!" }), null);
  assert.equal(parseCard(undefined), null);
});

test("prototype names are not card types, icons or accents", () => {
  const c = parseCard({ type: "constructor", icon: "constructor", accent: "toString" });
  assert.equal(c?.icon, "info");
  assert.equal(c?.accent, "slate");
});

test("the delivery wrapper shows the delivered content, not the wrapper", () => {
  const wrapped = "[Delivered in this chat by a scheduled job or alert since my last message. I didn't write it; it's context for my reply]\nHeads up: 2 things need you\n---\nSecond item\n[end of delivered context]\n\nwhat next?";
  assert.equal(unwrapDelivered(wrapped), "Heads up: 2 things need you");
  assert.equal(previewOf(wrapped), "Heads up: 2 things need you");
  assert.equal(titleOf(wrapped), "Heads up: 2 things need you");
  assert.equal(unwrapDelivered("plain text"), "plain text");
  assert.equal(previewOf(""), "no messages yet");
});

test("a wrapper with nothing delivered shows what the person typed after it", () => {
  const oneLine = "[Delivered in this chat by a scheduled job or alert since my last message. I didn't write it; it's context for my reply] [end of delivered context]\n\nPlan the trip";
  assert.equal(titleOf(oneLine), "Plan the trip");
  assert.equal(titleOf("[Delivered in this chat by a scheduled job or alert since my last message. I didn't write it; it's context for my reply]"), "");
});

test("an entry filed into an existing chat is not a schedule row", () => {
  const rows = threadRows([
    entry({ job: "morning", chat: "web-opencode-ses_a", kind: "reply", title: "Reply" }),
    entry({ job: "morning", chat: "web-opencode-ses_a", title: "Filed" }),
    entry({ job: "reminder", title: "Standalone" }),
  ], CHATS);
  assert.deepEqual(rows.map((r) => r.thread), ["schedule:reminder"]);
  const filed = filedByChat([entry({ chat: "web-opencode-ses_a", title: "Filed" })], CHATS);
  assert.equal(filed.get("web-opencode-ses_a")?.length, 1);
});

test("a reply with no chat has no row; an event with no chat goes to alerts", () => {
  assert.equal(targetOf(entry({ kind: "reply" }), CHATS), null);
  assert.deepEqual(targetOf(entry({ kind: "event", job: "approvals" }), CHATS), { thread: "alerts" });
  assert.deepEqual(targetOf(entry({ kind: "event", chat: "web-gone" }), CHATS), { thread: "alerts" }, "a deleted chat never resurrects");
  assert.deepEqual(targetOf(entry({ kind: "event", chat: "web-opencode-ses_a" }), CHATS), { chat: "web-opencode-ses_a" });
  assert.deepEqual(targetOf(entry({ job: "system" }), CHATS), { thread: "alerts" });
  assert.deepEqual(targetOf(entry({ job: "reminder", chat: "bad chat!" }), CHATS), { thread: "schedule:reminder" });
});

test("the top cards: unread and recent only, high priority first, newest next, at most three", () => {
  const card = (over: Partial<CardSpec> = {}): CardSpec => parseCard({ type: "notice", list: "top", ...over })!;
  const c = (key: string, at: number, over: Partial<CardSpec> = {}, unread = true): CardCandidate => ({ key, at, card: card(over), unread });
  const cands = [
    c("a", NOW - 5 * MIN),
    c("b", NOW - 1 * MIN, { priority: "high" }),
    c("c", NOW - 2 * MIN),
    c("d", NOW - 3 * MIN, { priority: "high" }),
    c("e", NOW - 4 * MIN),
    c("read", NOW - MIN, {}, false),
    c("old", NOW - 30 * 3_600_000),
    c("row", NOW - MIN, { list: "row" }),
  ];
  const got = topCards(cands, NOW).map((x) => x.key);
  assert.equal(MAX_TOP, 3);
  assert.deepEqual(got, ["b", "d", "c"]);
});

test("a card's hours decide how long it stands out, and a far-future stamp does not", () => {
  const short = parseCard({ type: "notice", list: "top", hours: 1 })!;
  assert.deepEqual(topCards([{ key: "x", at: NOW - 2 * 3_600_000, card: short, unread: true }], NOW), []);
  assert.deepEqual(topCards([{ key: "x", at: NOW + 10 * MIN, card: short, unread: true }], NOW), []);
  assert.deepEqual([...rowCardKeys([{ key: "r", at: NOW - MIN, card: parseCard({ type: "notice", list: "row" })!, unread: true }], NOW)], ["r"]);
});

test("the needs-you banner: the newest live event that is still unread", () => {
  const seen = (key: string) => (key === "web-opencode-ses_a" ? NOW : 0);
  const ev = (over: Partial<InboxEntry>) => entry({ kind: "event", job: "phone-browser", title: "Approve login", ...over });
  const older = ev({ at: NOW - 3 * MIN, chat: "web-opencode-ses_a", title: "Older" });
  const newest = ev({ at: NOW - 2 * MIN, job: "approvals", title: "Approve upload" });
  assert.equal(needsYouOf([older, newest], CHATS, seen, NOW)?.entry.title, "Approve upload");
  // A browser hand-off is dead after ten minutes.
  assert.equal(needsYouOf([ev({ at: NOW - 11 * MIN })], CHATS, seen, NOW), null);
  // A chat read after the event no longer shows it.
  assert.equal(needsYouOf([older], CHATS, seen, NOW), null);
  // A scheduled job's failure can wait a day.
  assert.equal(needsYouOf([ev({ job: "morning", at: NOW - 5 * 3_600_000 })], CHATS, seen, NOW)?.entry.job, "morning");
});

test("ages read as Android's: now, minutes, hours, days", () => {
  assert.equal(ageOf(NOW, NOW), "now");
  assert.equal(ageOf(NOW - 5 * MIN, NOW), "5m ago");
  assert.equal(ageOf(NOW - 2 * 3_600_000, NOW), "2h ago");
  assert.equal(ageOf(NOW - 3 * 86_400_000, NOW), "3d ago");
});

test("the first load stores a baseline: older items are read, later ones are unread", () => {
  const store = new MemStore();
  const base = baselineOf(store, NOW);
  assert.equal(base, NOW);
  assert.equal(baselineOf(store, NOW + 999), NOW, "a later load keeps the first baseline");
  assert.equal(seenAt(store, "chat-a", base), base, "an item never opened counts as seen up to the baseline");
  markSeen(store, "chat-a", NOW + 5);
  assert.equal(seenAt(store, "chat-a", base), NOW + 5);
  markSeen(store, "chat-a", NOW + 4);
  assert.equal(seenAt(store, "chat-a", base), NOW + 4, "marking unread lowers the seen mark");
});

test("a schedule thread goes by its readable title, never the slug", () => {
  assert.equal(threadName("weekly-plant-check", ["Weekly plant check"]), "Weekly plant check");
  assert.equal(threadName("r-d-review-due", ["Something else", "R&D review due"]), "R&D review due");
  // A sender whose title changes every time keeps one name, made from its id.
  assert.equal(threadName("backup-report", ["Done in 3 minutes"]), "Backup report");
  assert.equal(threadName("seed-count", ["seed-count"]), "Seed count");
  assert.equal(threadRows([entry({ job: "weekly-plant-check", title: "Weekly plant check" })], CHATS)[0].title, "Weekly plant check");
});
