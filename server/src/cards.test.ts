import test from "node:test";
import assert from "node:assert/strict";
import { cleanCard } from "./cards.js";

test("a card keeps only allowlisted, bounded fields", () => {
  const c = cleanCard({
    type: "Briefing", title: "  Heads up  ", summary: "Two things\nneed you this week", icon: "bell", accent: "amber",
    priority: "high", extra: "dropped",
    actions: [
      { label: "Open Gmail", url: "https://mail.google.com/x" },
      { label: "Ask", prompt: "What should I do first?" },
      { label: "Bad", url: "javascript:alert(1)" },
      { label: "Fourth", url: "https://x.y" },
    ],
  });
  assert.deepEqual(c, {
    type: "briefing", title: "Heads up", summary: "Two things need you this week", icon: "bell", accent: "amber", priority: "high",
    actions: [{ label: "Open Gmail", url: "https://mail.google.com/x" }, { label: "Ask", prompt: "What should I do first?" }],
  });
});

test("unknown icons, accents and priorities are dropped; the title falls back to the entry's", () => {
  const c = cleanCard({ type: "notice", icon: "skull", accent: "neon-pink", priority: "urgent!!" }, "Disk check");
  assert.deepEqual(c, { type: "notice", title: "Disk check" });
});

test("no type or a junk type means no card at all", () => {
  assert.equal(cleanCard(undefined), undefined);
  assert.equal(cleanCard("briefing"), undefined);
  assert.equal(cleanCard({ title: "x" }), undefined);
  assert.equal(cleanCard({ type: "<script>" }), undefined);
  assert.equal(cleanCard([{ type: "x" }]), undefined);
});

test("list presentation fields are allowlisted and bounded", () => {
  assert.deepEqual(cleanCard({ type: "briefing", list: "TOP", hours: 999.5, detail: "2 open", button: "A very long button label" }),
    { type: "briefing", list: "top", hours: 168, detail: "2 open", button: "A very long butt" });
  assert.deepEqual(cleanCard({ type: "briefing", list: "none", hours: 0, detail: " ", button: 3 }), { type: "briefing" });
});
