/** The X-Terminus-Client label: parsing, one session per id, what counts as active, and the file kept. */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVE_MS, SESSION_CAP, ClientSessions, clientOf, parseClient } from "../dist/clients.js";

const root = mkdtempSync(join(tmpdir(), "clients-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const book = () => {
  const file = join(root, `clients-${n++}.json`);
  return { file, sessions: new ClientSessions(() => file) };
};
const phone = { type: "android", version: "42", id: "phone-example1", name: "Example Phone 3" };
const tab = { type: "web", version: "202601020304", id: "web-example1", name: "Firefox on Linux" };
const T = Date.parse("2026-01-02T10:00:00Z");

describe("client label", () => {
  it("reads its fields and ignores the rest", () => {
    assert.deepEqual(parseClient("type=android; version=42; id=phone-example1; name=Example Phone 3; locale=en"), phone);
    assert.deepEqual(parseClient("type=web"), { type: "web", version: "", id: "", name: "" });
    assert.deepEqual(parseClient("type=web; id=../../x; name=<script>"), { type: "web", version: "", id: "", name: "" });
    for (const bad of ["", "version=42", "type=WEB", `type=web; name=${"x".repeat(400)}`, undefined, 7]) assert.equal(parseClient(bad), null, String(bad));
  });

  it("comes from the header, or the address for a stream that can't set one", () => {
    assert.equal(clientOf({ headers: { "x-terminus-client": "type=web; id=web-example1" }, url: "/api/busy" }).id, "web-example1");
    const url = `/api/wake?client=web&terminusClient=${encodeURIComponent("type=web; id=web-example2")}`;
    assert.equal(clientOf({ headers: {}, url }).id, "web-example2");
    assert.equal(clientOf({ headers: {}, url: "/api/busy" }), null);
  });
});

describe("client sessions", () => {
  it("keeps one session per id, with the latest version and the first time seen", () => {
    const { sessions } = book();
    sessions.begin(phone, T)(T);
    sessions.begin({ ...phone, version: "43" }, T + 1000)(T + 1000);
    sessions.begin(tab, T + 2000)(T + 2000);
    const active = sessions.active(T + 3000);
    assert.deepEqual(active.map((s) => [s.id, s.version]), [[tab.id, tab.version], [phone.id, "43"]]);
    assert.equal(active[1].firstSeen, new Date(T).toISOString());
  });

  it("is active while a request is open, and for a few minutes after", () => {
    const { sessions } = book();
    const close = sessions.begin(phone, T);
    const other = sessions.begin(phone, T);
    other(T + 10);
    assert.equal(sessions.active(T + 10 * ACTIVE_MS).length, 1);
    close(T + 10 * ACTIVE_MS);
    assert.equal(sessions.active(T + 10 * ACTIVE_MS + ACTIVE_MS - 1).length, 1);
    assert.equal(sessions.active(T + 11 * ACTIVE_MS).length, 0);
  });

  it("does not keep a label without an id", () => {
    const { sessions } = book();
    sessions.begin({ ...tab, id: "" }, T)(T);
    assert.deepEqual(sessions.active(T), []);
  });

  it("saves a readable file and reads it back", async () => {
    const { file, sessions } = book();
    sessions.begin(phone, T)(T);
    await sessions.flush(T);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(saved.sessions, [{ id: phone.id, type: "android", name: phone.name, version: "42", firstSeen: new Date(T).toISOString(), lastSeen: new Date(T).toISOString() }]);
    assert.equal(new ClientSessions(() => file).active(T + 1000)[0].name, phone.name);
  });

  it("drops month-old sessions and holds no more than the cap", async () => {
    const { file, sessions } = book();
    sessions.begin(tab, T - 31 * 86_400_000)(T - 31 * 86_400_000);
    for (let i = 0; i < SESSION_CAP + 5; i++) sessions.begin({ ...tab, id: `web-many-${i}` }, T + i)(T + i);
    await sessions.flush(T + 1000);
    const ids = JSON.parse(readFileSync(file, "utf8")).sessions.map((s) => s.id);
    assert.equal(ids.length, SESSION_CAP);
    assert.ok(!ids.includes(tab.id));
    assert.equal(ids[0], `web-many-${SESSION_CAP + 4}`);
  });

  it("starts empty from an unreadable file", () => {
    const { file, sessions } = book();
    writeFileSync(file, "{");
    assert.deepEqual(sessions.active(T), []);
  });
});
