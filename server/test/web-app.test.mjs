import { test } from "node:test";
import assert from "node:assert/strict";
import { oldAppRedirect, webAppFile } from "../dist/web-app.js";

test("the app lives at the root: index, hashed assets and root files", () => {
  assert.equal(webAppFile("/r/dist", "/"), "/r/dist/index.html");
  assert.equal(webAppFile("/r/dist", "/index.html"), "/r/dist/index.html");
  assert.equal(webAppFile("/r/dist", "/assets/a.js"), "/r/dist/assets/a.js");
  assert.equal(webAppFile("/r/dist", "/icon.png"), "/r/dist/icon.png");
  assert.equal(webAppFile("/r/dist", "/manifest.webmanifest"), "/r/dist/manifest.webmanifest");
});

test("server paths and escapes are not the app's", () => {
  for (const p of ["/terminus", "/terminus/2026-11-28/x.apk", "/api/chat", "/share/x", "/echo", "/app",
    "/assets/../x", "/assets/..%2f..%2fsecret", "/assets/%00", "/assets/%zz", "/a/b.png", "/noext"]) {
    assert.equal(webAppFile("/r/dist", p), null, p);
  }
  // An encoded absolute path stays a file name inside assets/, never the real /etc/passwd.
  assert.equal(webAppFile("/r/dist", "/assets/%2fetc%2fpasswd"), "/r/dist/assets/etc/passwd");
});

test("old /app links move to the root", () => {
  assert.equal(oldAppRedirect("/app"), "/");
  assert.equal(oldAppRedirect("/app/"), "/");
  assert.equal(oldAppRedirect("/app/assets/a.js"), "/assets/a.js");
  assert.equal(oldAppRedirect("/apple"), null);
  assert.equal(oldAppRedirect("/terminus"), null);
});
