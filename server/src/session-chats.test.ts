import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noteSessionChat, sessionChats, withChats } from "./session-chats.js";
import { readSessionThumb } from "./session-preview.js";

const dir = () => mkdtempSync(join(tmpdir(), "session-chats-"));

test("a recorded or matched session carries its chat id", () => {
  const d = dir();
  const file = join(d, "chats.json");
  noteSessionChat("one", "s-1", file);
  const replies = [{ chatId: "s-1", text: "**Done**", at: 2 }, { chatId: "s-2", text: "Matched line", at: 1 }];
  const out = withChats([{ id: "one", preview: "opening" }, { id: "two", preview: "Matched line" }, { id: "three" }], replies, true, file);
  assert.deepEqual(out, [{ id: "one", preview: "Done", chatId: "s-1" }, { id: "two", preview: "Matched line", chatId: "s-2" }, { id: "three" }]);
  assert.equal(sessionChats(file).two, "s-2");
  rmSync(d, { recursive: true, force: true });
});

test("the tile picture is the newest attachment still in the gallery", () => {
  const d = dir();
  const log = join(d, "t.jsonl");
  writeFileSync(log, "x /a/artifacts/chat-attach/t-1/old.jpg y\n x /a/artifacts/chat-attach/t-2/new.png\n");
  assert.equal(readSessionThumb(log, d), undefined);
  mkdirSync(join(d, "chat-attach", "t-2"), { recursive: true });
  writeFileSync(join(d, "chat-attach", "t-2", "new.png"), "p");
  assert.equal(readSessionThumb(log, d), "/terminus/chat-attach/t-2/new.png");
  rmSync(d, { recursive: true, force: true });
});
