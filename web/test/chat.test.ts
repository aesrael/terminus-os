import { test } from "node:test";
import assert from "node:assert/strict";
import { speechChunks, chatFiles, chipLabel, cleanQuote, contextRows, dispatch, exportText, ringOf, ringTokens, slashMatches, wireQuotes } from "../src/lib/chat.ts";
import { hear } from "../src/lib/dictate.ts";

test("quotes go out as blockquotes with their notes, then the message", () => {
  assert.equal(cleanQuote("  a   b \n\n c "), "a b\nc");
  assert.equal(wireQuotes([{ excerpt: "a\nb", comment: " why " }, { excerpt: "c", comment: "" }], "ok"), "> a\n> b\nwhy\n\n> c\n\nok");
  assert.equal(wireQuotes([], "x"), "x");
});

test("the ring fills against the window, warms at 70% and shows tokens", () => {
  assert.deepEqual(ringOf({ used: 373_203, window: 1_000_000, compactAt: 500_000 }), { used: 0.373203, ceiling: 0.5, tone: "calm", label: "373k" });
  assert.equal(ringOf({ used: 95, compactAt: 100 }).tone, "full");
  assert.equal(ringOf(null).label, "");
  assert.equal(ringTokens(1_200_000), "1.2m");
  assert.equal(contextRows({ used: 500, window: 1000, compactAt: 800, backend: "claude", costUsd: 2 })[0].sub, "500 of 1.0k · 50%");
});

test("the chip names the picked model, else what the chat last ran on, else the default", () => {
  assert.equal(chipLabel("opencode/deepseek-v4", "", ""), "deepseek");
  assert.equal(chipLabel("", "claude-sonnet-5-5", "opus"), "sonnet");
  assert.equal(chipLabel("", "", "sonnet"), "Default (sonnet)");
});

test("commands: the page's own, claude's as typed, skills in words, unknown refused", () => {
  const listed = [{ name: "/notebook", skill: true }, { name: "/init" }];
  assert.deepEqual(slashMatches("/n", listed).backend.map((c) => c.name), ["/notebook"]);
  assert.deepEqual(slashMatches("/notebook x", listed), { app: [], backend: [] });
  assert.deepEqual(dispatch("/compact", "claude", listed), { kind: "local", name: "/compact", arg: "" });
  assert.deepEqual(dispatch("/notebook find x", "claude", listed), { kind: "send", text: "/notebook find x" });
  assert.deepEqual(dispatch("/notebook find x", "codex", listed), { kind: "send", text: "Use the notebook skill. find x" });
  assert.deepEqual(dispatch("/init", "opencode", listed), { kind: "send", text: "/init", native: "init" });
  assert.deepEqual(dispatch("/nope", "codex", listed), { kind: "unknown", name: "/nope" });
  assert.deepEqual(dispatch("/tmp/a.txt is broken", "claude", []), { kind: "send", text: "/tmp/a.txt is broken" });
});

test("attachments list sent files and gallery files replies mention, once, newest first", () => {
  const files = chatFiles([
    { key: "1", role: "user", text: "", ts: 1, attachments: ["/terminus/chat-attach/t/a.jpg"] },
    { key: "2", role: "assistant", text: "[apk](http://100.1.2.3:9009/terminus/d/x.apk) at /Users/x/t/artifacts/d/x.apk and `/artifacts/d/r.pdf`. Not https://evil.example/terminus/z.png or /artifacts/../s.txt", ts: 2 },
  ]);
  assert.deepEqual(files.map((f) => f.href), ["/terminus/d/r.pdf", "/terminus/d/x.apk", "/terminus/chat-attach/t/a.jpg"]);
});

test("export has one block per message", () => {
  const out = exportText("T", "Claude", "", [{ key: "1", role: "user", text: "hi", ts: 0 }, { key: "2", role: "compact", text: "", ts: 0 }], 0);
  assert.match(out, /^T\nBackend: Claude · Model: default\n/);
  assert.equal(out.match(/\] (You|Claude):/g)?.length, 1);
});

test("dictation keeps finished sentences and replaces the one being heard", () => {
  const a = hear({ done: "", partial: "" }, [{ type: "partial", text: "hel" }, { type: "partial", text: "hello" }]);
  assert.deepEqual(a, { done: "", partial: "hello" });
  assert.deepEqual(hear(a, [{ type: "final", text: "Hello." }, { type: "partial", text: "and" }]), { done: "Hello.", partial: "and" });
});

test("a reply is spoken in short pieces, without web addresses", () => {
  assert.deepEqual(speechChunks("  "), []);
  assert.deepEqual(speechChunks("It is 3.5 km."), ["It is 3.5 km."]);
  assert.deepEqual(speechChunks("Done. See https://example.com/a?b=1 now"), ["Done. See link now"]);
  const long = `${"word ".repeat(120)}end. Short.`;
  const parts = speechChunks(long);
  assert.ok(parts.length > 2 && parts.every((p) => p.length <= 200));
  assert.equal(parts.join(" "), long.replace(/\s+/g, " ").trim());
});
