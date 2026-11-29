import { test } from "node:test";
import assert from "node:assert/strict";
import { cached, forget, keep, withBackend } from "../src/lib/cache.ts";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const chat = (backend: string, id: string, updatedAt: number) => ({ backend, id, title: id, updatedAt });

test("one backend answering replaces only its own rows", () => {
  const list = withBackend([chat("claude", "a", 1), chat("codex", "b", 2)], "claude", [chat("claude", "c", 3)]);
  assert.deepEqual(list.map((s) => s.id), ["c", "b"]);
});

test("the cache comes back, is trimmed, survives junk and is cleared", () => {
  const store = memory();
  keep("inbox", Array.from({ length: 250 }, (_, at) => ({ job: "j", title: "", body: "", at })), store);
  assert.equal(cached("inbox", store)?.length, 200);
  assert.equal(cached("inbox", store)?.[0].at, 50);
  store.setItem("terminus.web.cache.sessions", "{nope");
  assert.equal(cached("sessions", store), undefined);
  forget(store);
  assert.equal(cached("inbox", store), undefined);
});
