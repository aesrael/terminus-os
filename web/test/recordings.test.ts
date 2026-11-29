import { test } from "node:test";
import assert from "node:assert/strict";
import { byDay, dayLabel, recordingsOf, slot } from "../src/lib/recordings.ts";

const file = (u: string, t = 1) => ({ u, s: 2048, t });

test("only recordings are listed, newest first, once each, grouped by day", () => {
  const list = recordingsOf({ folders: {
    a: [file("http://100.1.2.3:9009/terminus/2026-11-22/1795339813376-rec-2026-11-22-09-30-01.m4a"), file("http://h/terminus/2026-11-22/narration.m4a"), file("http://h/terminus/2026-11-22/rec-notes.pdf")],
    b: [file("http://h/terminus/2026-11-23/rec-2026-11-23-15-04-03-long-walk.m4a"), file("http://h/terminus/2026-11-23/9-rec-2026-11-22-09-30-01.m4a", 5)],
  } });
  assert.deepEqual(list.map((r) => [r.name, r.label, r.startMin]), [["rec-2026-11-23-15-04-03-long-walk.m4a", "long-walk", 914], ["rec-2026-11-22-09-30-01.m4a", "", 570]]);
  assert.equal(list[1].href, "/terminus/2026-11-23/9-rec-2026-11-22-09-30-01.m4a");
  assert.deepEqual(byDay(list).map(([d, r]) => [d, r.length]), [["2026-11-23", 1], ["2026-11-22", 1]]);
  assert.equal(slot(list[1]), "09:30");
  assert.equal(slot(list[1], 3), "09:30 · 0:03");
  assert.equal(slot(list[0], 300), "15:14 – 15:19");
  const now = new Date(2026, 10, 23, 12).getTime();
  assert.equal(dayLabel("2026-11-23", now), "Today · 2026-11-23");
  assert.equal(dayLabel("2026-11-22", now), "Yesterday · 2026-11-22");
  assert.deepEqual(recordingsOf({}), []);
});
