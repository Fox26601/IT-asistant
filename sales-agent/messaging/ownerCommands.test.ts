import assert from "node:assert/strict";
import { test } from "node:test";
import type { Update } from "grammy/types";
import type { OwnerModeStore } from "./ownerMode.js";
import { createClientBot, type OwnerReads } from "./telegram.js";

const OWNER_ID = 390914758;
const OTHER_ID = 555000111;

function harness() {
  const reads: string[] = [];
  const ownerReads: OwnerReads = {
    orders: async (id, q) => {
      reads.push(`orders:${id}:${q.kind}:${q.status ?? ""}`);
      return [{ kind: q.kind ?? "payment", id: "x1", ref: "abcd1234", status: "paid", label: "", amount_minor: 5000, currency: "USD", customer: "j***@example.com", created_at: "", updated_at: "" }];
    },
    stuck: async (id) => {
      reads.push(`stuck:${id}`);
      return { thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 }, counts: { bookings: 0, customs: 0, physical: 0 }, items: [] };
    },
    digest: async (id, period) => {
      reads.push(`digest:${id}:${period}`);
      return { period, paid: { count: 0, revenue: [] }, by_kind: [], new_subscriptions: 0, disputes_opened: 0, open_disputes: 0, failed_payments: 0, dead_letter_jobs: 0, stuck: { bookings: 0, customs: 0, physical: 0 } };
    },
    health: async (id) => {
      reads.push(`health:${id}`);
      return { database_ok: true, dispute_table_ready: true, jobs_pending: 0, jobs_failed_24h: 0, oldest_pending_job_seconds: 0, webhooks_stuck: 0, failed_payments_15m: 0, open_disputes: 0, owner_push_enabled: true, owner_push_configured: true };
    },
    siteReady: async () => {
      reads.push("ready");
      return true;
    },
  };
  const turns: string[] = [];
  const apiCalls: Array<{ method: string; payload: any }> = [];
  const ownerMode: OwnerModeStore = { isClient: async () => false, setClient: async () => undefined };
  const bot = createClientBot({
    token: "123456:TEST",
    ownerUserId: String(OWNER_ID),
    ownerUserIds: [String(OWNER_ID)],
    ownerMode,
    ownerReads,
    clientTurn: async (_c, t) => void turns.push(t),
    clientStart: async () => undefined,
  });
  bot.botInfo = { id: 123456, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false } as any;
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: true } as any;
  });
  let updateId = 1;
  const cmd = (fromId: number, text: string, chatType: "private" | "group" = "private", isBot = false) =>
    bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date: 0,
        chat: { id: chatType === "private" ? fromId : -1001, type: chatType },
        from: { id: fromId, is_bot: isBot, first_name: "T" },
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
      },
    } as Update);
  const sent = () => apiCalls.filter((c) => c.method === "sendMessage").map((c) => String(c.payload.text));
  return { reads, turns, cmd, sent };
}

test("owner commands in a private chat read the site and reply", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/orders booking");
  await h.cmd(OWNER_ID, "/pending");
  await h.cmd(OWNER_ID, "/stuck");
  await h.cmd(OWNER_ID, "/digest weekly");
  await h.cmd(OWNER_ID, "/status");
  assert.ok(h.reads.includes(`orders:${OWNER_ID}:booking:`));
  assert.ok(h.reads.includes(`orders:${OWNER_ID}:customs:open`));
  assert.ok(h.reads.includes(`digest:${OWNER_ID}:weekly`));
  assert.ok(h.reads.includes(`health:${OWNER_ID}`));
  assert.ok(h.reads.includes("ready"));
  assert.equal(h.sent().length, 5);
});

test("non-owner commands are ignored with no site call and no reply", async () => {
  const h = harness();
  for (const c of ["/orders", "/pending", "/stuck", "/digest"]) await h.cmd(OTHER_ID, c);
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.sent(), []);
});

test("owner commands in a group chat are ignored with no site call", async () => {
  const h = harness();
  for (const c of ["/orders", "/pending", "/stuck", "/digest"]) await h.cmd(OWNER_ID, c, "group");
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.sent(), []);
});

test("a bot sender carrying the owner id is refused", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/orders", "private", true);
  assert.deepEqual(h.reads, []);
});

test("invalid /orders argument does not reach the site", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/orders ../../admin");
  assert.deepEqual(h.reads, []);
  assert.equal(h.sent().length, 1);
});
