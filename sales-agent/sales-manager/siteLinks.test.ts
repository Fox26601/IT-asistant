import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSiteLinks } from "./siteLinks.js";

test("links are absolute on the canonical base", () => {
  const links = buildSiteLinks("https://site.example/", {
    book: "/book",
    customs: "/customs",
    browse: "/browse",
  });
  assert.deepEqual(links, {
    book: "https://site.example/book",
    customs: "https://site.example/customs",
    browse: "https://site.example/browse",
  });
});

test("paths that leave the site or are malformed are dropped", () => {
  const links = buildSiteLinks("https://site.example", {
    book: "//evil.example/x",
    customs: "https://evil.example/x",
    browse: "/has space",
  });
  assert.deepEqual(links, {});
});

test("missing route table yields no links", () => {
  assert.deepEqual(buildSiteLinks("https://site.example", undefined), {});
});
