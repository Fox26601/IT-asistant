import pg from "pg";
import { config } from "../../config/env.js";

const { Pool } = pg;

/** Bot state lives only in this schema. Runtime never issues DDL. */
export const IT_ASSISTANT_SCHEMA = "it_assistant";

export const REQUIRED_TABLES = [
  "sessions",
  "escalations",
  "app_meta",
  "owner_notified_events",
  "owner_reminder_state",
  "owner_rate_buckets",
  "owner_mail_drafts",
  "owner_reply_drafts",
  "owner_ai_cb_tokens",
  "owner_flow_state",
] as const;

export type SqlQuery = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Record<string, unknown>[]>;

let pool: pg.Pool | null = null;
let schemaReady: Promise<void> | null = null;

export function databaseUrl(): string {
  return (
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    config.databaseUrl ||
    ""
  );
}

/** Compile a tagged template into a parameterized query. Values never splice into SQL. */
export function compileSql(
  strings: TemplateStringsArray,
  values: unknown[]
): { text: string; values: unknown[] } {
  let text = "";
  for (let i = 0; i < strings.length; i++) {
    text += strings[i];
    if (i < values.length) text += `$${i + 1}`;
  }
  return { text, values };
}

export function postgresSslOption(
  url: string
): false | { rejectUnauthorized: boolean } {
  try {
    const parsed = new URL(url);
    const mode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
    if (mode === "disable") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return mode === "require" || mode === "verify-full" || mode === "verify-ca"
        ? { rejectUnauthorized: mode !== "require" }
        : false;
    }
    return { rejectUnauthorized: true };
  } catch {
    return { rejectUnauthorized: true };
  }
}

function getPool(): pg.Pool {
  if (pool) return pool;
  const url = databaseUrl();
  if (!url) {
    throw new Error(
      "DATABASE_URL (or POSTGRES_URL) is required. Set the HornyFans it_assistant DSN."
    );
  }
  const ssl = postgresSslOption(url);
  pool = new Pool({
    connectionString: url,
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: ssl === false ? undefined : ssl,
  });
  pool.on("error", (err) => {
    console.error("[pg] idle client error", err instanceof Error ? err.message : "error");
  });
  return pool;
}

export function getSql(): SqlQuery {
  return async (strings, ...values) => {
    const compiled = compileSql(strings, values);
    const result = await getPool().query(compiled.text, compiled.values);
    return result.rows as Record<string, unknown>[];
  };
}

export async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const rows = await getSql()`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = ${IT_ASSISTANT_SCHEMA}
          AND table_name = ANY(${[...REQUIRED_TABLES]})
      `;
      const present = new Set(
        rows.map((row) => String(row.table_name || "")).filter(Boolean)
      );
      const missing = REQUIRED_TABLES.filter((name) => !present.has(name));
      if (missing.length) {
        throw new Error(
          `it_assistant schema is missing required tables: ${missing.join(", ")}`
        );
      }
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

export async function getMeta(key: string): Promise<string> {
  await ensureSchema();
  const rows = await getSql()`
    SELECT value FROM it_assistant.app_meta WHERE key = ${key} LIMIT 1
  `;
  const row = rows[0] as { value?: string } | undefined;
  return row?.value?.trim() || "";
}

export async function setMeta(key: string, value: string): Promise<void> {
  await ensureSchema();
  const now = new Date().toISOString();
  await getSql()`
    INSERT INTO it_assistant.app_meta (key, value, updated_at)
    VALUES (${key}, ${value}, ${now})
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      updated_at = EXCLUDED.updated_at
  `;
}

export async function checkOwnerRateLimit(
  bucketKey: string,
  limit = 30,
  windowSeconds = 60
): Promise<boolean> {
  await ensureSchema();
  const rows = (await getSql()`
    INSERT INTO it_assistant.owner_rate_buckets (bucket_key, count, window_start)
    VALUES (${bucketKey}, 1, NOW())
    ON CONFLICT (bucket_key) DO UPDATE SET
      count = CASE
        WHEN it_assistant.owner_rate_buckets.window_start + (${windowSeconds} * INTERVAL '1 second') <= NOW() THEN 1
        ELSE it_assistant.owner_rate_buckets.count + 1
      END,
      window_start = CASE
        WHEN it_assistant.owner_rate_buckets.window_start + (${windowSeconds} * INTERVAL '1 second') <= NOW() THEN NOW()
        ELSE it_assistant.owner_rate_buckets.window_start
      END
    RETURNING count
  `) as Array<{ count: number }>;
  const count = Number(rows[0]?.count ?? 0);
  return count <= limit;
}
