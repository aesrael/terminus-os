import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

interface Rules { galleryMedia: (u: string) => string | null; handler: RegExp; badUrl: RegExp }
const context: Record<string, any> = { URL, location: { origin: "http://127.0.0.1:9009" }, document: { addEventListener() {} }, addEventListener() {} };
context.window = context;
runInNewContext(readFileSync(new URL("../public/phone-bridge.js", import.meta.url), "utf8"), context);
const rules = context.__web.rules as Rules;

test("only gallery files load by themselves", () => {
  assert.equal(rules.galleryMedia("http://100.100.1.2:9009/terminus/d/a.png"), "/terminus/d/a.png");
  for (const u of ["https://evil.example/x.png?leak=1", "//evil.example/x.png", "/screenshot?url=https://evil.example&x=.png", "http://evil.example:9009/terminus/a.png", "file:///etc/x.png"]) {
    assert.equal(rules.galleryMedia(u), null, u);
  }
});

test("only the renderer's own handlers survive", () => {
  assert.ok(rules.handler.test("document.getElementById('steps3').classList.toggle('open')"));
  assert.ok(rules.handler.test("__bgStop(this)"));
  for (const h of ["alert(1)", "__bgStop(this);alert(1)", "document.getElementById('a');x().classList.toggle('open')"]) assert.ok(!rules.handler.test(h), h);
  assert.ok(rules.badUrl.test("  javascript:alert(1)"));
});
