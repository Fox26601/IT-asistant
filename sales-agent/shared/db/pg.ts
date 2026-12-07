import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { config } from "../../config/env.js";

let sql: NeonQueryFunction<false, false> | null = null;
let schemaReady: Promise<void> | null = null;

export function databaseUrl(): string {
  return (
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    config.databaseUrl ||
    ""
  );
}

export function getSql(): NeonQueryFunction<false, false> {
  if (sql) return sql;
  const url = databaseUrl();
  if (!url) {
    throw new Error(
      "DATABASE_URL (or POSTGRES_URL) is required. Connect Vercel Postgres / Neon to this project."
    );
  }
  sql = neon(url);
  return sql;
}

export async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const q = getSql();
      await q`
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          channel TEXT NOT NULL,
          external_user_id TEXT NOT NULL,
          status TEXT NOT NULL,
          slots_json TEXT NOT NULL,
          messages_json TEXT NOT NULL,
          calendar_event_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `;
      await q`
        CREATE INDEX IF NOT EXISTS idx_sessions_channel_user
          ON sessions(channel, external_user_id)
      `;
      await q`
        CREATE TABLE IF NOT EXISTS escalations (
          escalation_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          question TEXT,
          status TEXT NOT NULL,
          answer TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          delivered_at TEXT,
          PRIMARY KEY (escalation_id, session_id)
        )
      `;
      await q`
        CREATE INDEX IF NOT EXISTS idx_escalations_status
          ON escalations(status)
      `;
      await q`
        CREATE INDEX IF NOT EXISTS idx_escalations_session
          ON escalations(session_id)
      `;
      await q`
        CREATE TABLE IF NOT EXISTS app_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_notified_events (
          event_id TEXT PRIMARY KEY,
          source TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_reminder_state (
          item_key TEXT PRIMARY KEY,
          last_sent_at TEXT NOT NULL
        )
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_rate_buckets (
          bucket_key TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          window_start TIMESTAMPTZ NOT NULL
        )
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_mail_drafts (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          mailbox TEXT NOT NULL,
          to_addr TEXT NOT NULL,
          recipient_kind TEXT NOT NULL,
          order_kind TEXT,
          order_id TEXT,
          subject TEXT NOT NULL,
          body TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          external_ack BOOLEAN NOT NULL DEFAULT FALSE,
          default_ack BOOLEAN NOT NULL DEFAULT FALSE,
          status TEXT NOT NULL,
          error_code TEXT,
          provider_message_id TEXT,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `;
      await q`
        CREATE INDEX IF NOT EXISTS idx_owner_mail_drafts_owner_created
          ON owner_mail_drafts(owner_id, created_at DESC)
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_reply_drafts (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          body TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          source TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `;
      await q`
        CREATE INDEX IF NOT EXISTS idx_owner_reply_drafts_owner_created
          ON owner_reply_drafts(owner_id, created_at DESC)
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_ai_cb_tokens (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          owner_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `;
      await q`
        CREATE INDEX IF NOT EXISTS idx_owner_ai_cb_tokens_owner
          ON owner_ai_cb_tokens(owner_id, expires_at)
      `;
      await q`
        CREATE TABLE IF NOT EXISTS owner_flow_state (
          owner_id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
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
    SELECT value FROM app_meta WHERE key = ${key} LIMIT 1
  `;
  const row = rows[0] as { value?: string } | undefined;
  return row?.value?.trim() || "";
}

export async function setMeta(key: string, value: string): Promise<void> {
  await ensureSchema();
  const now = new Date().toISOString();
  await getSql()`
    INSERT INTO app_meta (key, value, updated_at)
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
    INSERT INTO owner_rate_buckets (bucket_key, count, window_start)
    VALUES (${bucketKey}, 1, NOW())
    ON CONFLICT (bucket_key) DO UPDATE SET
      count = CASE
        WHEN owner_rate_buckets.window_start + (${windowSeconds} * INTERVAL '1 second') <= NOW() THEN 1
        ELSE owner_rate_buckets.count + 1
      END,
      window_start = CASE
        WHEN owner_rate_buckets.window_start + (${windowSeconds} * INTERVAL '1 second') <= NOW() THEN NOW()
        ELSE owner_rate_buckets.window_start
      END
    RETURNING count
  `) as Array<{ count: number }>;
  const count = Number(rows[0]?.count ?? 0);
  return count <= limit;
}
