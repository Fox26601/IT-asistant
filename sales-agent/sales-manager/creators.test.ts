import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCreatorDirectory,
  creatorsForFormat,
  selectCreators,
  shapeCatalogForModel,
} from "./creators.js";
import { buildSiteLinks } from "./siteLinks.js";
import { catalogFixture } from "./__fixtures__/catalog.js";

const names = (list: { name: string }[]) => list.map((e) => e.name);

test("in-person request allows only creators with personal availability", () => {
  const dir = buildCreatorDirectory(catalogFixture);
  assert.deepEqual(names(creatorsForFormat(dir, "personal")), ["Alpha"]);
  const selection = selectCreators(dir, "personal");
  assert.deepEqual(names(selection.creators), ["Alpha"]);
  assert.equal(selection.none_available, false);
});

test("webcam and customs sets come from their own data fields", () => {
  const dir = buildCreatorDirectory(catalogFixture);
  assert.deepEqual(names(creatorsForFormat(dir, "webcam")), ["Alpha", "Bravo"]);
  assert.deepEqual(names(creatorsForFormat(dir, "customs")), ["Alpha", "Charlie"]);
});

test("creators with no available format are not in the directory", () => {
  const dir = buildCreatorDirectory(catalogFixture);
  assert.ok(!names(dir).includes("Delta"));
});

test("empty format reports alternatives from the same data", () => {
  const dir = buildCreatorDirectory({
    ...catalogFixture,
    creators: catalogFixture.creators.map((c) => ({ ...c, meeting_types: ["webcam"] })),
  });
  const selection = selectCreators(dir, "personal");
  assert.equal(selection.none_available, true);
  assert.deepEqual(selection.creators, []);
  assert.deepEqual(selection.other_formats.webcam, ["Alpha", "Bravo"]);
  assert.deepEqual(selection.other_formats.customs, ["Alpha", "Charlie"]);
});

test("names drop the @ so Telegram does not render a mention", () => {
  const dir = buildCreatorDirectory(catalogFixture);
  assert.ok(dir.every((e) => !e.name.startsWith("@")));
});

test("catalog view for the model has absolute links, no bare paths, no media", () => {
  const links = buildSiteLinks("https://site.example", catalogFixture.site_paths);
  const view = shapeCatalogForModel(catalogFixture, links);
  assert.ok(view);
  const serialized = JSON.stringify(view);
  assert.ok(!/"\/[a-z]/i.test(serialized), "no bare slash path values");
  assert.equal(
    (view.site_links as Record<string, string>).book,
    "https://site.example/book"
  );
  const roster = view.creators as { name: string; available_formats: string[] }[];
  assert.deepEqual(roster.map((c) => c.name).sort(), ["Alpha", "Bravo", "Charlie"]);
  assert.deepEqual(roster.find((c) => c.name === "Alpha")?.available_formats, [
    "personal",
    "webcam",
    "customs",
  ]);
  assert.deepEqual(
    (view.creators_by_format as Record<string, string[]>).personal,
    ["Alpha"]
  );
});

test("shapeCatalogForModel drops creator emails logins phones from poisoned catalog", () => {
  const links = buildSiteLinks("https://site.example", catalogFixture.site_paths);
  const poisoned = {
    ...catalogFixture,
    creators: catalogFixture.creators.map((c) => ({
      ...c,
      creator_email: `${c.slug}@leaked.example`,
      email: `${c.slug}@leaked.example`,
      login: `login_${c.slug}`,
      phone: "+15551234567",
      telegram_id: "999001",
      admin_path: "/admin/creators/1",
      kyc_status: "verified",
    })),
  };
  const view = shapeCatalogForModel(poisoned, links);
  assert.ok(view);
  const serialized = JSON.stringify(view);
  assert.ok(!serialized.includes("@leaked.example"));
  assert.ok(!serialized.includes("login_"));
  assert.ok(!serialized.includes("+15551234567"));
  assert.ok(!serialized.includes("999001"));
  assert.ok(!serialized.includes("/admin/creators"));
  assert.ok(!serialized.includes("kyc_status"));
  assert.ok(!/"email"\s*:/.test(serialized));
  assert.ok(!/"creator_email"\s*:/.test(serialized));
  assert.ok(!/"login"\s*:/.test(serialized));
});
