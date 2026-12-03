import assert from "node:assert/strict";
import { test } from "node:test";
import type { Update } from "grammy/types";
import { signOwnerEvent } from "../shared/security/ownerSignature.js";
import { redactSecrets } from "../shared/security/redact.js";
import { createClientBot, type OwnerReads } from "../messaging/telegram.js";
import type { OwnerModeStore } from "../messaging/ownerMode.js";
import type { OwnerWriteDeps } from "./actionCallbacks.js";
import { formatDigest } from "./digestFormat.js";
import { extractActionButtons, formatOwnerEvent, parseOwnerEvent } from "./eventFormat.js";
import {
  OwnerApiError,
  executeOwnerAction,
  fetchDigest,
  fetchOwnerIntake,
  normalizeIntakeStatus,
  ownerApiPost,
  stepOwnerAction,
} from "./ownerApi.js";
import { handleOwnerEvent, type EventStore } from "./ownerEventHandler.js";
import { parsePauseArgs, parsePauseCallback } from "./pauseCommand.js";

const SECRET = "test-owner-notify-secret-0123456789";
const NOW = Date.UTC(2026, 11, 3, 10, 0, 0);
const nowSec = Math.floor(NOW / 1000);
const OWNER_ID = 390914758;
const OTHER_ID = 555000111;

function memoryStore(): EventStore {
  const ids = new Set<string>();
  return {
    async claim(id) {
      if (ids.has(id)) return false;
      ids.add(id);
      return true;
    },
    async release(id) {
      ids.delete(id);
    },
  };
}

test("eventFormat formats Phase 2 event types and extracts safe action buttons", () => {
  for (const [type, expected] of [
    ["booking.confirmed", "Бронь подтверждена"],
    ["customs.accepted", "Кастом принят в работу"],
    ["physical_order.cancelled", "Физический заказ отменён"],
    ["intake.paused", "на паузу"],
    ["intake.resumed", "возобновлён"],
  ] as const) {
    const ev = parseOwnerEvent({
      event_id: `ev:${type}`,
      type,
      severity: "info",
      occurred_at: "2026-12-03T10:00:00Z",
      data: { order_id: "ord-12345678", target: "bookings", reason: "maintenance" },
    });
    assert.ok(ev);
    assert.ok(formatOwnerEvent(ev).includes(expected), `${type} -> ${formatOwnerEvent(ev)}`);
  }

  const btns = extractActionButtons([
    { label: "✅ Подтвердить", token: "oa:valid_token_1234567890", action: "booking.confirm" },
    { label: "bad", token: "not-oa-prefix", action: "x" },
    { label: "too long", token: `oa:${"x".repeat(70)}`, action: "x" },
  ]);
  assert.equal(btns.length, 1);
  assert.equal(btns[0].token, "oa:valid_token_1234567890");
});

test("handleOwnerEvent attaches InlineKeyboard for data.actions when attachActions is enabled", async () => {
  const body = JSON.stringify({
    event_id: "paid:act:1",
    type: "payment.paid",
    severity: "info",
    occurred_at: "2026-12-03T10:00:00Z",
    data: {
      kind: "customs",
      amount_minor: 7500,
      currency: "USD",
      customer: "b***@example.com",
      payment_ref: "pay1234",
      order_kind: "customs",
      order_id: "cust-12345678",
      actions: [
        { label: "👍 Принять", token: "oa:tok_accept_000111222", action: "customs.accept" },
        { label: "❌ Отменить", token: "oa:tok_cancel_000111222", action: "customs.cancel" },
      ],
    },
  });
  const sent: Array<{ text: string; hasMarkup: boolean }> = [];
  const res = await handleOwnerEvent(
    {
      rawBody: body,
      timestampHeader: String(nowSec),
      signatureHeader: signOwnerEvent(SECRET, nowSec, body),
    },
    {
      secrets: [SECRET],
      store: memoryStore(),
      send: async (text, opts) => {
        sent.push({ text, hasMarkup: Boolean(opts?.replyMarkup) });
        return "sent";
      },
      attachActions: true,
      nowMs: NOW,
    }
  );
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].hasMarkup, true);

  const sentDisabled: Array<{ hasMarkup: boolean }> = [];
  const res2 = await handleOwnerEvent(
    {
      rawBody: body,
      timestampHeader: String(nowSec),
      signatureHeader: signOwnerEvent(SECRET, nowSec, body),
    },
    {
      secrets: [SECRET],
      store: memoryStore(),
      send: async (_t, opts) => {
        sentDisabled.push({ hasMarkup: Boolean(opts?.replyMarkup) });
        return "sent";
      },
      attachActions: false,
      nowMs: NOW,
    }
  );
  assert.equal(res2.status, 200);
  assert.equal(sentDisabled[0].hasMarkup, false);
});

test("formatDigest includes active intake pause section", () => {
  const txt = formatDigest({
    period: "daily",
    paid: { count: 2, revenue: [{ currency: "USD", amount_minor: 5000, count: 2 }] },
    by_kind: [],
    new_subscriptions: 0,
    disputes_opened: 0,
    open_disputes: 0,
    failed_payments: 0,
    dead_letter_jobs: 0,
    stuck: { bookings: 0, customs: 0, physical: 0 },
    intake_pause: {
      bookings: { paused: true, pause_until: "2026-12-04T10:00:00Z", reason: "travel" },
      customs: { paused: false },
    },
  });
  assert.ok(txt.includes("Приём заказов"));
  assert.ok(txt.includes("Брони: ⏸ на паузе"));
  assert.ok(txt.includes("travel"));
  assert.ok(txt.includes("Кастомы: активны"));
});

test("ownerApiPost maps write_disabled, already_consumed, state_conflict, token_expired", async () => {
  const cases: Array<[number, string, string]> = [
    [503, "write_disabled", "write_disabled"],
    [409, "already_consumed", "already_consumed"],
    [409, "state_conflict", "state_conflict"],
    [410, "token_expired", "token_expired"],
    [429, "rate_limited", "rate_limited"],
  ];
  for (const [status, error, expectedKind] of cases) {
    await assert.rejects(
      () =>
        ownerApiPost(
          "/api/owner/actions/step",
          "390914758",
          { token: "oa:abc" },
          {},
          {
            baseUrl: "https://site.example",
            secret: "owner-api-secret",
            fetchImpl: async () =>
              new Response(JSON.stringify({ ok: false, error }), { status }),
          }
        ),
      (err) => err instanceof OwnerApiError && err.kind === expectedKind
    );
  }
});

test("redactSecrets masks OWNER_ACTION_SIGNING_SECRET and oa: tokens", () => {
  const out = redactSecrets("OWNER_ACTION_SIGNING_SECRET=supersecret123 token=oa:AbCdEfGhIjKlMnOpQr");
  assert.ok(!out.includes("supersecret123"));
  assert.ok(!out.includes("AbCdEfGhIjKlMnOpQr"));
});

test("parsePauseCallback and parsePauseArgs handle valid and invalid inputs", () => {
  assert.deepEqual(parsePauseCallback("op:b:1440"), { target: "bookings", paused: true, ttlMinutes: 1440 });
  assert.deepEqual(parsePauseCallback("op:c:0"), { target: "customs", paused: true, ttlMinutes: 0 });
  assert.deepEqual(parsePauseCallback("op:r:a"), { target: "both", paused: false, ttlMinutes: 0 });
  assert.equal(parsePauseCallback("op:x:1440"), null);

  assert.equal(parsePauseArgs(""), "status");
  assert.deepEqual(parsePauseArgs("bookings 24h busy week"), {
    target: "bookings",
    paused: true,
    ttlMinutes: 1440,
    reason: "busy week",
  });
  assert.deepEqual(parsePauseArgs("resume customs"), {
    target: "customs",
    paused: false,
    ttlMinutes: 0,
  });
  assert.equal(parsePauseArgs("unknown 24h"), "invalid");
});

function callbackHarness(opts: { assistantEnabled?: boolean; rateAllowed?: boolean } = {}) {
  const calls: string[] = [];
  const apiCalls: Array<{ method: string; payload: any }> = [];
  const reads: OwnerReads = {
    orders: async () => [],
    stuck: async () => ({ thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 }, counts: { bookings: 0, customs: 0, physical: 0 }, items: [] }),
    digest: async (_id, period) => ({ period, paid: { count: 0, revenue: [] }, by_kind: [], new_subscriptions: 0, disputes_opened: 0, open_disputes: 0, failed_payments: 0, dead_letter_jobs: 0, stuck: { bookings: 0, customs: 0, physical: 0 } }),
    health: async () => ({ database_ok: true, dispute_table_ready: true, jobs_pending: 0, jobs_failed_24h: 0, oldest_pending_job_seconds: 0, webhooks_stuck: 0, failed_payments_15m: 0, open_disputes: 0, owner_push_enabled: true, owner_push_configured: true }),
    siteReady: async () => true,
  };
  const ownerWrites: OwnerWriteDeps = {
    assistantEnabled: opts.assistantEnabled ?? true,
    intake: async (id) => {
      calls.push(`intake:${id}`);
      return { bookings: { paused: true, reason: "maintenance" }, customs: { paused: false } };
    },
    issue: async (id, input) => {
      calls.push(`issue:${id}:${input.action}:${input.object_id ?? ""}`);
      return { ok: true, token: "oa:step1_pause_token_1234", step: 1, requires_confirm: true, expires_at: "2026-12-03T11:00:00Z" };
    },
    step: async (id, tok) => {
      calls.push(`step:${id}:${tok}`);
      if (tok === "oa:confirm_booking_1") {
        return { ok: true, executed: true, action: "booking.confirm", object_type: "booking", object_id: "bk-11112222", status: "confirmed", version: 2 };
      }
      if (tok === "oa:accept_custom_1") {
        return {
          ok: true,
          executed: true,
          action: "customs.accept",
          object_type: "customs_request",
          object_id: "cu-11112222",
          status: "accepted",
          version: 2,
          next_actions: [
            { label: "✅ Выполнить", token: "oa:fulfill_custom_1", action: "customs.fulfill" },
            { label: "❌ Отменить", token: "oa:cancel_custom_1", action: "customs.cancel" },
          ],
        };
      }
      if (tok === "oa:write_disabled") {
        throw new OwnerApiError("write_disabled", 503, "write_disabled");
      }
      return {
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "oa:step2_confirm_token_9999",
        action: tok === "oa:step1_pause_token_1234" ? "intake.set_pause" : "booking.cancel",
        object_type: tok === "oa:step1_pause_token_1234" ? "site_setting" : "booking",
        object_id: tok === "oa:step1_pause_token_1234" ? "bookings" : "bk-11112222",
        expected_status: "pending",
        expected_version: 1,
        preview: tok === "oa:step1_pause_token_1234" ? { target: "bookings", paused: true, ttl_minutes: 1440 } : {},
      };
    },
    execute: async (id, tok, idem) => {
      calls.push(`execute:${id}:${tok}:${idem ?? ""}`);
      return { ok: true, executed: true, action: "booking.cancel", object_type: "booking", object_id: "bk-11112222", status: "cancelled", version: 2 };
    },
    checkRateLimit: opts.rateAllowed === undefined ? undefined : async () => opts.rateAllowed!,
  };

  const ownerMode: OwnerModeStore = { isClient: async () => false, setClient: async () => undefined };
  const bot = createClientBot({
    token: "123456:TEST",
    ownerUserId: String(OWNER_ID),
    ownerUserIds: [String(OWNER_ID)],
    ownerMode,
    ownerReads: reads,
    ownerWrites,
    clientTurn: async () => undefined,
    clientStart: async () => undefined,
  });
  bot.botInfo = { id: 123456, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false } as any;
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: true } as any;
  });

  let updateId = 1;
  const cb = (fromId: number, data: string, chatType: "private" | "group" = "private", isBot = false) =>
    bot.handleUpdate({
      update_id: updateId++,
      callback_query: {
        id: `cb_${updateId}`,
        from: { id: fromId, is_bot: isBot, first_name: "U" },
        chat_instance: "ci",
        data,
        message: {
          message_id: 10,
          date: 0,
          chat: { id: chatType === "private" ? fromId : -1009, type: chatType },
          text: "💰 Оплата: кастом",
        },
      },
    } as Update);
  const cmd = (fromId: number, text: string, chatType: "private" | "group" = "private") =>
    bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date: 0,
        chat: { id: chatType === "private" ? fromId : -1009, type: chatType },
        from: { id: fromId, is_bot: false, first_name: "U" },
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
      },
    } as Update);

  return { calls, apiCalls, cb, cmd };
}

test("callback_query rejects non-owner, group chat, and bot senders with zero site calls", async () => {
  const h = callbackHarness();
  await h.cb(OTHER_ID, "oa:confirm_booking_1", "private");
  await h.cb(OWNER_ID, "oa:confirm_booking_1", "group");
  await h.cb(OWNER_ID, "oa:confirm_booking_1", "private", true);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.apiCalls, []);
});

test("callback_query blocks writes when OWNER_ASSISTANT_ENABLED=false", async () => {
  const h = callbackHarness({ assistantEnabled: false });
  await h.cb(OWNER_ID, "oa:confirm_booking_1");
  await h.cb(OWNER_ID, "op:b:1440");
  assert.deepEqual(h.calls, []);
  const answers = h.apiCalls.filter((c) => c.method === "answerCallbackQuery");
  assert.equal(answers.length, 2);
  assert.ok(String(answers[0].payload.text).includes("OWNER_ASSISTANT_ENABLED=false"));
});

test("callback_query rate limit blocks before calling site", async () => {
  const h = callbackHarness({ rateAllowed: false });
  await h.cb(OWNER_ID, "oa:confirm_booking_1");
  assert.deepEqual(h.calls, []);
  const ans = h.apiCalls.find((c) => c.method === "answerCallbackQuery");
  assert.ok(String(ans?.payload.text).includes("Слишком много"));
});

test("1-step booking.confirm and customs.accept update card and swap follow-up buttons", async () => {
  const h = callbackHarness();
  await h.cb(OWNER_ID, "oa:confirm_booking_1");
  assert.ok(h.calls.includes(`step:${OWNER_ID}:oa:confirm_booking_1`));
  const edit1 = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(edit1?.payload.text.includes("Бронь подтверждена"));
  assert.deepEqual(edit1?.payload.reply_markup.inline_keyboard, []);

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "oa:accept_custom_1");
  const edit2 = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(edit2?.payload.text.includes("Кастом принят в работу"));
  const rows = edit2?.payload.reply_markup.inline_keyboard;
  assert.equal(rows[0].length, 2);
  assert.equal(rows[0][0].callback_data, "oa:fulfill_custom_1");
  assert.equal(rows[0][1].callback_data, "oa:cancel_custom_1");
});

test("2-step flow: step1 -> confirm prompt -> oa_cancel aborts, oa2 executes with Idempotency-Key", async () => {
  const h = callbackHarness();
  await h.cb(OWNER_ID, "oa:cancel_booking_1");
  const editPrompt = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(editPrompt?.payload.text.includes("Подтвердить отмену брони"));
  const kb = editPrompt?.payload.reply_markup.inline_keyboard;
  assert.equal(kb[0][0].callback_data, "oa2:oa:step2_confirm_token_9999");
  assert.equal(kb[0][1].callback_data, "oa_cancel");

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "oa_cancel");
  assert.equal(h.calls.filter((c) => c.startsWith("execute:")).length, 0);
  const editCancel = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(editCancel?.payload.text.includes("Действие отменено"));

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "oa2:oa:step2_confirm_token_9999");
  assert.ok(h.calls.some((c) => c.startsWith(`execute:${OWNER_ID}:oa:step2_confirm_token_9999:tgexec:`)));
});

test("503 write_disabled surfaces clear kill-switch alert", async () => {
  const h = callbackHarness();
  await h.cb(OWNER_ID, "oa:write_disabled");
  const ans = h.apiCalls.find((c) => c.method === "answerCallbackQuery");
  assert.ok(String(ans?.payload.text).includes("OWNER_WRITE_ENABLED=false"));
});

test("/pause command enforces owner-private auth and 2-step confirmation", async () => {
  const h = callbackHarness();
  await h.cmd(OTHER_ID, "/pause");
  await h.cmd(OWNER_ID, "/pause", "group");
  assert.deepEqual(h.calls, []);

  await h.cmd(OWNER_ID, "/pause");
  assert.ok(h.calls.includes(`intake:${OWNER_ID}`));
  const menuMsg = h.apiCalls.find((c) => c.method === "sendMessage");
  assert.ok(menuMsg?.payload.text.includes("Приём заказов"));
  assert.ok(menuMsg?.payload.reply_markup.inline_keyboard.length >= 3);

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "op:b:1440");
  assert.ok(h.calls.includes(`issue:${OWNER_ID}:intake.set_pause:bookings`));
  assert.ok(h.calls.includes(`step:${OWNER_ID}:oa:step1_pause_token_1234`));
  const confirmEdit = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(confirmEdit?.payload.text.includes("Поставить на паузу (брони) на 24 ч"));
  assert.equal(confirmEdit?.payload.reply_markup.inline_keyboard[0][0].callback_data, "oa2:oa:step2_confirm_token_9999");
});

test("normalizeIntakeStatus and ownerApi contract match HornyFans flat intake and strict token body", async () => {
  const flat = normalizeIntakeStatus({
    bookings_paused: true,
    bookings_pause_until: "2026-12-04T10:00:00Z",
    bookings_reason: "maintenance",
    customs_paused: false,
  });
  assert.deepEqual(flat, {
    bookings: { paused: true, pause_until: "2026-12-04T10:00:00Z", reason: "maintenance" },
    customs: { paused: false },
  });

  const captured: Array<{ path: string; body: string; idem: string | null }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    const headers = new Headers(init?.headers);
    captured.push({
      path: new URL(u).pathname,
      body: String(init?.body ?? ""),
      idem: headers.get("Idempotency-Key"),
    });
    if (u.includes("/api/owner/intake")) {
      return new Response(
        JSON.stringify({ ok: true, intake: { bookings_paused: true, customs_paused: false } }),
        { status: 200 }
      );
    }
    if (u.includes("/api/owner/digest")) {
      return new Response(
        JSON.stringify({
          ok: true,
          digest: {
            period: "daily",
            paid: { count: 0, revenue: [] },
            by_kind: [],
            new_subscriptions: 0,
            disputes_opened: 0,
            open_disputes: 0,
            failed_payments: 0,
            dead_letter_jobs: 0,
            stuck: { bookings: 0, customs: 0, physical: 0 },
            intake_pause: { bookings_paused: true, customs_paused: false },
          },
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({ ok: true, executed: true, action: "booking.confirm", object_type: "booking", object_id: "b1", status: "confirmed", version: 2 }),
      { status: 200 }
    );
  }) as typeof fetch;

  const deps = { baseUrl: "https://site.example", secret: "owner-api-secret", fetchImpl: mockFetch };
  const intake = await fetchOwnerIntake("390914758", deps);
  assert.equal(intake.bookings.paused, true);
  assert.equal(intake.customs.paused, false);

  const digest = await fetchDigest("390914758", "daily", deps);
  assert.equal(digest.intake_pause?.bookings.paused, true);

  await stepOwnerAction("390914758", "oa:step1_tok", "tgstep:123", deps);
  await executeOwnerAction("390914758", "oa:step2_tok", "tgexec:456", deps);
  const postCalls = captured.filter((c) => c.path.includes("/actions/"));
  assert.equal(postCalls.length, 2);
  assert.deepEqual(JSON.parse(postCalls[0].body), { token: "oa:step1_tok" });
  assert.equal(postCalls[0].idem, "tgstep:123");
  assert.deepEqual(JSON.parse(postCalls[1].body), { token: "oa:step2_tok" });
  assert.equal(postCalls[1].idem, "tgexec:456");
});
