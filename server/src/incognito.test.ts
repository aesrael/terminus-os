import test from "node:test";
import assert from "node:assert/strict";
import { INCOGNITO_NOTE, incognitoText } from "./incognito.js";

test("incognito turns carry the keep-nothing note once", () => {
  assert.equal(incognitoText("hi", false, false), "hi");
  const t = incognitoText("hi", true, false);
  assert.ok(t.startsWith(INCOGNITO_NOTE));
  assert.ok(t.endsWith("\n\nhi"));
  assert.equal(incognitoText(t, true, false), t, "never doubled");
  assert.equal(incognitoText("/compact", true, true), "/compact", "native commands untouched");
  assert.match(INCOGNITO_NOTE, /notebook/);
});
