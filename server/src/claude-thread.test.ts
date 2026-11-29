import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeThread, sentMessage } from "./claude-thread.js";

const at = (s: number) => new Date(1_793_610_000_000 + s * 1000).toISOString();
const user = (content: unknown, s: number, extra: object = {}) => ({ type: "user", timestamp: at(s), message: { content }, ...extra });
const said = (text: string, s: number) => ({ type: "assistant", timestamp: at(s), message: { content: [{ type: "text", text }] } });
const used = (name: string, input: object, s: number) => ({ type: "assistant", timestamp: at(s), message: { content: [{ type: "tool_use", name, input }] } });
const result = (s: number) => user([{ type: "tool_result", content: "ok" }], s);
const run = (rows: object[]) => claudeThread(rows.map((r) => JSON.stringify(r)).join("\n"), (i) => String((i as { command?: string }).command ?? ""));

test("one reply per message: closing words, the work behind it as steps, mid-reply messages above it", () => {
  const rows = run([
    user("build it", 1),
    said("Looking first.", 2),
    used("Bash", { command: "ls" }, 3),
    result(4),
    { type: "attachment", timestamp: at(5), attachment: { type: "queued_command", commandMode: "prompt", prompt: "also an apk" } },
    { type: "attachment", timestamp: at(5), attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>x</task-notification>" } },
    said("Done.", 6),
  ]);
  assert.deepEqual(rows.map((r) => [r.role, r.text]), [["user", "build it"], ["user", "also an apk"], ["assistant", "Done."]]);
  assert.deepEqual(rows[2].steps?.map((s) => [s.kind, s.label, s.detail]), [["reasoning", "Looking first.", "Looking first."], ["tool", "run Bash", "ls"]]);
});

test("harness lines end a reply without showing; compactions and failures keep their place", () => {
  const rows = run([
    user("a", 1), said("one", 2),
    user("<task-notification>\n<task-id>x</task-id>\n</task-notification>", 3), said("two", 4),
    user("This session is being continued…", 5, { isCompactSummary: true }),
    user("meta", 6, { isMeta: true }),
    user("b", 7), { ...said("You've hit your limit", 8), isApiErrorMessage: true },
    user("c", 9), used("Bash", { command: "sleep" }, 10), user("[Request interrupted by user]", 11),
  ]);
  assert.deepEqual(rows.map((r) => [r.role, r.text]), [
    ["user", "a"], ["assistant", "one"], ["assistant", "two"], ["compact", ""],
    ["user", "b"], ["error", "You've hit your limit"], ["user", "c"], ["assistant", ""],
  ]);
});

test("typed text loses its wrappers and attachments become gallery paths", () => {
  const raw = "<agentbook>\nstale\n</agentbook>\n\n[Delivered in this chat by a scheduled job or alert since my last message]\nBrief [x]\n[end of delivered context]\n\n"
    + "look\n\nAttached files (read them with your file tools):\n- /Users/x/terminus/artifacts/chat-attach/t-1/a.jpg (image/jpeg)\n- /etc/passwd\n- /x/artifacts/../secret";
  assert.deepEqual(sentMessage(raw), { text: "look", files: ["/terminus/chat-attach/t-1/a.jpg"] });
});
