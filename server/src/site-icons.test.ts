import test from "node:test";
import assert from "node:assert/strict";
import { iconHostOf, iconHrefIn, iconType, publicHost } from "./site-icons.js";

test("icon paths accept public hosts only", () => {
  assert.equal(iconHostOf("/terminus/_icons/BBC.co.uk"), "bbc.co.uk");
  assert.equal(iconHostOf("/terminus/_icons/news.ycombinator.com"), "news.ycombinator.com");
  for (const bad of ["localhost", "192.168.1.10", "10.0.0.1", "printer.local", "nas.lan", "router", "a..b.com", "-x.com", "x.com/../etc", "x.com:8080"]) {
    assert.equal(iconHostOf(`/terminus/_icons/${bad}`), null, bad);
  }
  assert.equal(iconHostOf("/terminus/_tiles/1/0/0.png"), null);
  assert.equal(publicHost("1.1.1.1"), null);
});

test("page icon links resolve, preferring apple-touch-icon", () => {
  const html = `<head><link rel="stylesheet" href="/a.css"><link rel="icon" href="/fav.png"><link rel="apple-touch-icon" href="https://cdn.x.com/t.png"></head>`;
  assert.equal(iconHrefIn(html, "https://x.com/"), "https://cdn.x.com/t.png");
  assert.equal(iconHrefIn(`<link href='img/i.ico' rel='shortcut icon'>`, "https://y.org/"), "https://y.org/img/i.ico");
  assert.equal(iconHrefIn(`<link rel=icon href=/f.svg type="image/svg+xml">`, "https://z.io/"), "https://z.io/f.svg");
  assert.equal(iconHrefIn(`<link rel="icon" href="data:image/png;base64,AAAA">`, "https://z.io/"), null);
  assert.equal(iconHrefIn(`<link rel="icon" href="javascript:alert(1)">`, "https://z.io/"), null);
  assert.equal(iconHrefIn(`<p>no icons</p>`, "https://z.io/"), null);
});

test("icon type comes from the header or the bytes, never from html", () => {
  assert.equal(iconType("image/png; charset=binary", Buffer.from("x")), "image/png");
  assert.equal(iconType("application/octet-stream", Buffer.from([0, 0, 1, 0, 1])), "image/x-icon");
  assert.equal(iconType(null, Buffer.from([0x89, 0x50, 0x4e, 0x47])), "image/png");
  assert.equal(iconType("text/plain", Buffer.from("<svg xmlns='x'></svg>")), "image/svg+xml");
  assert.equal(iconType("text/html", Buffer.from("<!doctype html><html>")), null);
});
