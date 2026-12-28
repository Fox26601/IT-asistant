import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  compileSql,
  IT_ASSISTANT_SCHEMA,
  postgresSslOption,
  REQUIRED_TABLES,
} from "./pg.js";

test("tagged SQL becomes numbered parameters", () => {
  const compiled = compileSql(
    ["SELECT * FROM it_assistant.sessions WHERE id = ", " AND status = ", ""] as unknown as TemplateStringsArray,
    ["abc", "open"]
  );
  assert.equal(
    compiled.text,
    "SELECT * FROM it_assistant.sessions WHERE id = $1 AND status = $2"
  );
  assert.deepEqual(compiled.values, ["abc", "open"]);
});

test("remote Postgres URLs require SSL; localhost can disable it", () => {
  assert.deepEqual(
    postgresSslOption("postgresql://u:p@db.example.test:5432/app"),
    { rejectUnauthorized: true }
  );
  assert.equal(
    postgresSslOption("postgresql://u:p@localhost:5432/app"),
    false
  );
  assert.equal(
    postgresSslOption("postgresql://u:p@db.example.test:5432/app?sslmode=disable"),
    false
  );
});

test("runtime schema check names all ten it_assistant tables and no Neon driver", () => {
  assert.equal(IT_ASSISTANT_SCHEMA, "it_assistant");
  assert.equal(REQUIRED_TABLES.length, 10);
  const src = readFileSync(new URL("./pg.ts", import.meta.url), "utf8");
  assert.equal(src.includes("CREATE TABLE"), false);
  assert.equal(src.includes("@neondatabase/serverless"), false);
  assert.match(src, /information_schema\.tables/);
});

test("SQL sources qualify bot tables as it_assistant and do not mention Neon", () => {
  const roots = [
    new URL("../../sales-manager/db/", import.meta.url),
    new URL("../../owner-assistant/", import.meta.url),
    new URL("./", import.meta.url),
  ];
  const files: string[] = [];
  for (const root of roots) {
    const dir = root.pathname;
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".ts") && !name.endsWith(".test.ts")) {
        files.push(join(dir, name));
      }
    }
  }
  const sqlFiles = files.filter((file) => {
    const text = readFileSync(file, "utf8");
    return text.includes("getSql()");
  });
  assert.ok(sqlFiles.length >= 6);
  const unqualified =
    /\b(?:FROM|INTO|UPDATE|DELETE FROM)\s+(?:sessions|escalations|app_meta|owner_notified_events|owner_reminder_state|owner_rate_buckets|owner_mail_drafts|owner_reply_drafts|owner_ai_cb_tokens|owner_flow_state)\b/;
  for (const file of sqlFiles) {
    const text = readFileSync(file, "utf8");
    assert.equal(text.includes("@neondatabase"), false, file);
    assert.equal(text.includes("CREATE TABLE"), false, file);
    assert.equal(unqualified.test(text), false, file);
  }
});
