import assert from "node:assert/strict";
import { test } from "node:test";
import { activeLine, browserName, clientTag, labelled, labelledUrl } from "../src/lib/client.ts";

test("a browser is named by browser and system", () => {
  assert.equal(browserName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"), "Chrome on Mac");
  assert.equal(browserName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"), "Safari on iPhone");
  assert.equal(browserName("Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0"), "Firefox on Linux");
  assert.equal(browserName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0"), "Edge on Windows");
  assert.equal(browserName(""), "Browser");
});

test("requests and stream addresses carry one label per browser", () => {
  const tag = clientTag();
  assert.match(tag, /^type=web; id=web-[0-9a-f]{18}; name=/);
  assert.equal(clientTag(), tag);
  assert.deepEqual(labelled({ Accept: "text/plain" }), { Accept: "text/plain", "X-Terminus-Client": tag });
  assert.equal(labelledUrl("/api/wake?client=web"), `/api/wake?client=web&terminusClient=${encodeURIComponent(tag)}`);
});

test("who is active reads as names, repeats counted", () => {
  const at = "2026-01-02T10:00:00.000Z";
  const s = (type: string, name: string) => ({ type, name, version: "1", lastSeen: at });
  assert.equal(activeLine([s("android", "Example Phone 3"), s("web", "Firefox on Linux"), s("web", "Firefox on Linux"), s("web", "")]), "Example Phone 3, Firefox on Linux ×2, Browser");
  assert.equal(activeLine([]), "");
});
