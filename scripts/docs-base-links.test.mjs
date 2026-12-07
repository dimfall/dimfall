import assert from "node:assert/strict";
import { test } from "node:test";
import { withBase } from "./docs-base-links.mjs";

test("links written from the root get the base", () => {
  assert.equal(
    withBase('<a href="/install/docker/">x</a><img src="/a.png">', "/dimfall"),
    '<a href="/dimfall/install/docker/">x</a><img src="/dimfall/a.png">',
  );
});

test("links that already carry the base, external and protocol-relative links stay", () => {
  const html =
    '<a href="/dimfall/">h</a><a href="/dimfall/x/">x</a><a href="https://e.test/">e</a><a href="//cdn.test/a">c</a><a href="#top">t</a><a href="../up/">u</a>';
  assert.equal(withBase(html, "/dimfall"), html);
});

test("a path that only starts like the base is not mistaken for it", () => {
  assert.equal(
    withBase('<a href="/dimfallen/">x</a>', "/dimfall"),
    '<a href="/dimfall/dimfallen/">x</a>',
  );
});

test("at the root of a host nothing changes", () => {
  const html = '<a href="/install/docker/">x</a>';
  assert.equal(withBase(html, "/"), html);
  assert.equal(withBase(html, undefined), html);
  assert.equal(withBase(html, "/dimfall/"), '<a href="/dimfall/install/docker/">x</a>');
});
