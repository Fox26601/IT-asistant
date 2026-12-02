import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "../__fixtures__/catalog.js";
import {
  checkoutLine,
  disallowedMentions,
  formatGrounding,
  groundedReplySchema,
  groundingFromCatalogData,
  groundingInstruction,
  mentionedNames,
} from "./grounding.js";
import { CREATOR_WORDING_POLICY, SIGNOFF_POLICY, SYSTEM_PROMPT } from "./prompts.js";

const grounding = groundingFromCatalogData({ catalog: catalogFixture });

test("naming a creator unavailable for the chosen format is flagged", () => {
  const active = formatGrounding(grounding, "personal");
  assert.ok(active);
  assert.deepEqual(active.allowed, ["Alpha"]);
  assert.deepEqual(
    disallowedMentions("Для встречи подойдут Alpha и Charlie", grounding, active),
    ["Charlie"]
  );
  assert.deepEqual(disallowedMentions("Подойдёт Alpha", grounding, active), []);
});

test("no chosen format means nothing is flagged", () => {
  assert.deepEqual(disallowedMentions("Alpha, Bravo", grounding, null), []);
});

test("names match as whole words only", () => {
  assert.deepEqual(mentionedNames("Alphabet soup", ["Alpha"]), []);
  assert.deepEqual(mentionedNames("Это alpha.", ["Alpha"]), ["Alpha"]);
});

test("reply schema constrains offered creators to the allowed enum", () => {
  const schema = groundedReplySchema(["Alpha"]) as any;
  const offered = (schema.properties as Record<string, any>).creators_offered;
  assert.deepEqual(offered.items.enum, ["Alpha"]);
  assert.deepEqual(schema.required, ["reply", "creators_offered"]);
  assert.deepEqual((groundedReplySchema([]) as any).required, ["reply"]);
});

test("a format with no creators is stated as such", () => {
  const empty = groundingFromCatalogData({
    catalog: { ...catalogFixture, creators: [], customs: { creators: [] } },
  });
  const active = formatGrounding(empty, "personal");
  assert.ok(active);
  assert.match(groundingInstruction(empty, active), /No creator is available/);
});

test("turn instruction carries absolute links only", () => {
  const withLinks = groundingFromCatalogData({
    catalog: catalogFixture,
  });
  const text = groundingInstruction(
    { ...withLinks, links: { book: "https://site.example/book" } },
    null
  );
  assert.match(text, /https:\/\/site\.example\/book/);
  assert.ok(!/(^|\s)\/[a-z]/i.test(text));
  assert.equal(
    checkoutLine({ book: "https://site.example/book" }),
    "Checkout is on the website: https://site.example/book"
  );
});

test("prompts mention only registered bot commands", () => {
  const registered = new Set(["start", "client", "status"]);
  for (const text of [SYSTEM_PROMPT, CREATOR_WORDING_POLICY, SIGNOFF_POLICY]) {
    for (const m of text.matchAll(/(^|[\s(])\/([a-z_]+)/gi)) {
      assert.ok(registered.has(m[2]), `unregistered slash path in prompt: /${m[2]}`);
    }
  }
});
