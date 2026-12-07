import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { Hono } from "hono";
import type { Update } from "grammy/types";
import { applyOwnerBotProfile, CLIENT_COMMANDS, OWNER_COMMANDS } from "../messaging/botProfile.js";
import type { OwnerModeStore } from "../messaging/ownerMode.js";
import { createClientBot, type OwnerReads } from "../messaging/telegram.js";
import { buildOrdersView } from "./cardsView.js";
import { resolveMiniAppUrl, verifyTelegramInitData } from "./miniAppAuth.js";
import { mountMiniAppRoutes, type MiniAppDeps } from "./miniAppRoutes.js";
import { handleOwnerDialogue, type OwnerDialogueDeps } from "./ownerDialogue.js";
import type { OwnerOrderItem } from "./ownerApi.js";

const BOT_TOKEN = "987654:TEST_BOT_TOKEN_FOR_INIT_DATA";
const OWNER_ID = 390914758;
const OTHER_ID = 555000111;
const NOW_SEC = 1_796_300_000;

function signInitData(
  fields: Record<string, string>,
  botToken = BOT_TOKEN
): string {
  const pairs = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const check = pairs.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken, "utf8").digest();
  const hash = createHmac("sha256", secretKey).update(check, "utf8").digest("hex");
  const sp = new URLSearchParams();
  for (const [k, v] of pairs) sp.set(k, v);
  sp.set("hash", hash);
  return sp.toString();
}

test("verifyTelegramInitData validates HMAC, freshness, bot flag, and owner allowlist", () => {
  const valid = signInitData({
    auth_date: String(NOW_SEC - 60),
    query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil", username: "daniil" }),
  });

  const ok = verifyTelegramInitData(valid, {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    nowSec: NOW_SEC,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.ownerId, String(OWNER_ID));
    assert.equal(ok.user.username, "daniil");
  }

  // Tampered payload
  const tampered = valid.replace("Daniil", "Evil");
  assert.deepEqual(
    verifyTelegramInitData(tampered, {
      botToken: BOT_TOKEN,
      ownerAllowlist: [String(OWNER_ID)],
      nowSec: NOW_SEC,
    }),
    { ok: false, status: 401, error: "invalid_init_data" }
  );

  // Expired auth_date (> 24h)
  const expired = signInitData({
    auth_date: String(NOW_SEC - 90_000),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  assert.deepEqual(
    verifyTelegramInitData(expired, {
      botToken: BOT_TOKEN,
      ownerAllowlist: [String(OWNER_ID)],
      nowSec: NOW_SEC,
    }),
    { ok: false, status: 401, error: "expired_init_data" }
  );

  // Non-owner user
  const nonOwner = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OTHER_ID, first_name: "Stranger" }),
  });
  assert.deepEqual(
    verifyTelegramInitData(nonOwner, {
      botToken: BOT_TOKEN,
      ownerAllowlist: [String(OWNER_ID)],
      nowSec: NOW_SEC,
    }),
    { ok: false, status: 403, error: "forbidden" }
  );

  // Bot account spoofing owner id
  const botUser = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, is_bot: true }),
  });
  assert.deepEqual(
    verifyTelegramInitData(botUser, {
      botToken: BOT_TOKEN,
      ownerAllowlist: [String(OWNER_ID)],
      nowSec: NOW_SEC,
    }),
    { ok: false, status: 403, error: "forbidden" }
  );

  // Unconfigured allowlist fails closed
  assert.deepEqual(
    verifyTelegramInitData(valid, {
      botToken: BOT_TOKEN,
      ownerAllowlist: [],
      nowSec: NOW_SEC,
    }),
    { ok: false, status: 503, error: "not_configured" }
  );
});

test("resolveMiniAppUrl accepts public HTTPS and rejects localhost/http", () => {
  assert.equal(resolveMiniAppUrl("https://bot.example.com/", "orders"), "https://bot.example.com/owner-app?tab=orders");
  assert.equal(
    resolveMiniAppUrl("https://bot.example.com/", { tab: "queue", queue: "ai" }),
    "https://bot.example.com/owner-app?tab=queue&queue=ai"
  );
  assert.equal(resolveMiniAppUrl("http://bot.example.com"), null);
  assert.equal(resolveMiniAppUrl("https://localhost:3000"), null);
});

test("Mini App routes enforce initData auth, proxy reads, and gate writes through 2-step actions", async () => {
  const calls: string[] = [];
  const app = new Hono();
  const mockDeps: Partial<MiniAppDeps> = {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    mailEnabled: false,
    nowSec: () => NOW_SEC,
    digest: async (_id, period) => ({
      period,
      paid: { count: 3, revenue: [{ currency: "USD", amount_minor: 15000, count: 3 }] },
      by_kind: [{ kind: "booking", count: 2 }, { kind: "customs", count: 1 }],
      new_subscriptions: 1,
      disputes_opened: 0,
      open_disputes: 0,
      failed_payments: 0,
      dead_letter_jobs: 0,
      stuck: { bookings: 0, customs: 0, physical: 0 },
    }),
    health: async () => ({
      database_ok: true,
      dispute_table_ready: true,
      jobs_pending: 0,
      jobs_failed_24h: 0,
      oldest_pending_job_seconds: 0,
      webhooks_stuck: 0,
      failed_payments_15m: 0,
      open_disputes: 0,
      owner_push_enabled: true,
      owner_push_configured: true,
    }),
    siteReady: async () => true,
    intake: async () => ({
      bookings: { paused: false },
      customs: { paused: false },
    }),
    stuck: async () => ({
      thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
      counts: { bookings: 0, customs: 0, physical: 0 },
      items: [],
    }),
    supportSummary: async () => ({
      generated_at: "",
      threads_awaiting: 0,
      threads: [],
      stash_open: 0,
      stash: [],
      escalations_open: 0,
      escalations: [],
      voice_tickets_open: 0,
      voice_tickets: [],
    }),
    aiEscalations: async (_id, limit) => {
      calls.push(`aiEscalations:${limit ?? 40}`);
      return {
        generatedAt: "2026-12-07T10:00:00Z",
        items: [
          {
            id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            status: "open",
            question: "How much for custom?",
            topic: "price",
            context_excerpt: "",
            proposed_answer: "See menu",
            answer_text: "",
            priority: 1,
            occurrences: 2,
            last_seen_at: "2026-12-07T09:00:00Z",
            human_active: false,
            kind: "normal",
            snooze_until: null,
            muted_until: null,
            awaiting_redraft: false,
            resolved_reason: "",
          },
          {
            id: "ffffffff-1111-4222-8333-444444444444",
            status: "open",
            question: "snoozed",
            topic: "noise",
            context_excerpt: "",
            proposed_answer: "",
            answer_text: "",
            priority: 1,
            occurrences: 1,
            last_seen_at: "2026-12-07T08:00:00Z",
            human_active: false,
            kind: "normal",
            snooze_until: "2099-01-01T00:00:00Z",
            muted_until: null,
            awaiting_redraft: false,
            resolved_reason: "",
          },
        ],
      };
    },
    orders: async (_id, q) => {
      calls.push(`orders:${q.kind ?? "all"}:${q.status ?? "all"}`);
      return [{
        kind: "booking",
        id: "bk-111122223333",
        ref: "BK-9988",
        status: "paid",
        label: "Session",
        amount_minor: 10000,
        currency: "USD",
        customer: "a***@example.com",
        created_at: "2026-12-03T10:00:00Z",
        updated_at: "2026-12-03T10:00:00Z",
      }];
    },
    issue: async (_id, input) => {
      calls.push(`issue:${input.action}:${input.object_id}`);
      return { ok: true, token: "tok1", step: 1, requires_confirm: true, expires_at: "2026-12-03T12:00:00Z" };
    },
    step: async () => {
      calls.push("step");
      return {
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "ctok1",
        action: "intake.set_pause",
        object_type: "site_setting",
        object_id: "both",
      };
    },
    execute: async (_id, token) => {
      calls.push(`execute:${token}`);
      return {
        ok: true,
        executed: true,
        action: "intake.set_pause",
        object_type: "site_setting",
        object_id: "both",
        status: "paused",
      };
    },
  };
  mountMiniAppRoutes(app, mockDeps);

  const htmlRes = await app.request("/owner-app");
  assert.equal(htmlRes.status, 200);
  const csp = htmlRes.headers.get("content-security-policy") || "";
  assert.ok(csp.includes("script-src"), "CSP must declare script-src");
  assert.ok(csp.includes("https://telegram.org"), "CSP must allow Telegram WebApp script host");
  assert.ok(csp.includes("connect-src 'self'"), "CSP must keep API connect-src locked to self");
  const html = await htmlRes.text();
  assert.ok(html.includes("telegram-web-app.js"));
  assert.ok(!html.includes(BOT_TOKEN));
  // Template-literal trap: /\/+$/ inside `...` collapses to //+$/ and comments out the script.
  assert.ok(!html.includes("replace(//+$"), "owner-app inline JS must not contain broken trailing-slash regex");
  assert.ok(
    html.includes('base.replace(new RegExp("/+$"), "")'),
    "owner-app must emit safe RegExp for trailing-slash trim"
  );
  const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1] || "")
    .filter((body) => body.trim().length > 0);
  assert.ok(inlineScripts.length >= 1, "owner-app must ship inline boot script");
  for (const body of inlineScripts) {
    assert.doesNotThrow(() => new Function(body), "owner-app inline JS must parse");
  }

  // Unauthenticated API call fails closed
  const unauth = await app.request("/webapp/api/bootstrap");
  assert.equal(unauth.status, 401);
  assert.deepEqual(calls, []);

  // Valid owner initData succeeds
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const boot = await app.request("/webapp/api/bootstrap", {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(boot.status, 200);
  const bootJson = await boot.json() as any;
  assert.equal(bootJson.ok, true);
  assert.equal(bootJson.owner.id, OWNER_ID);

  // Action preview without confirm does not execute
  const preview = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({ action: "intake.set_pause", object_type: "site_setting", object_id: "both", confirm: false }),
  });
  assert.equal(preview.status, 200);
  const previewJson = await preview.json() as any;
  assert.equal(previewJson.needs_confirm, true);
  assert.ok(!calls.some((c) => c.startsWith("execute:")));

  // Confirmed action executes via /actions/execute
  const exec = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({ action: "intake.set_pause", object_type: "site_setting", object_id: "both", confirm: true }),
  });
  assert.equal(exec.status, 200);
  assert.ok(calls.includes("execute:ctok1"));

  // Disallowed action rejected
  const badAction = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({ action: "db.drop", object_type: "x", object_id: "1" }),
  });
  assert.equal(badAction.status, 400);

  // Support reply blocked when mailEnabled=false
  const mailBlocked = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({ action: "support.reply_chat", object_type: "support_thread", object_id: "t1" }),
  });
  assert.equal(mailBlocked.status, 403);

  // AI escalations list for Mini App Сводка / Очередь→AI
  const aiEsc = await app.request("/webapp/api/ai/escalations", {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(aiEsc.status, 200);
  const aiJson = (await aiEsc.json()) as any;
  assert.equal(aiJson.ok, true);
  assert.equal(aiJson.open_count, 1);
  assert.equal(aiJson.items.length, 2);
  assert.ok(calls.includes("aiEscalations:40"));

  assert.ok(html.includes("AI эскалации"), "digest KPI for open AI escalations");
  assert.ok(html.includes("Очередь → AI"), "KPI subtitle navigates to queue AI");
  assert.ok(html.includes("/webapp/api/ai/escalations"), "client loads AI escalations API");
  assert.ok(html.includes('queuePanel === "ai"') || html.includes("queuePanel === 'ai'"), "queue AI panel branch");
  assert.ok(html.includes("goToAiQueue"), "digest card navigates to AI queue");
});

test("buildOrdersView escapes HTML, masks customer in spoiler, and respects 64-byte callback limit", () => {
  const items: OwnerOrderItem[] = Array.from({ length: 7 }, (_, i) => ({
    kind: "booking",
    id: `00000000-0000-0000-0000-00000000000${i}`,
    ref: `BK-<script>${i}`,
    status: "open",
    label: "Test",
    amount_minor: 5000 + i * 100,
    currency: "USD",
    customer: `u${i}@example.com`,
    created_at: "",
    updated_at: "",
  }));

  const card = buildOrdersView({
    kind: "booking",
    status: "all",
    page: 0,
    items: items.map((it, i) => ({ ...it, status: `s<${i}>` })),
    publicBaseUrl: "https://bot.example.com",
  });
  assert.ok(!card.text.includes("<script>"));
  assert.ok(card.text.includes("s&lt;0&gt;"));
  assert.ok(card.text.includes("<tg-spoiler>"));
  for (const row of card.replyMarkup.inline_keyboard) {
    for (const btn of row) {
      if ("callback_data" in btn && btn.callback_data) {
        assert.ok(Buffer.byteLength(btn.callback_data, "utf8") <= 64, btn.callback_data);
      }
    }
  }
  const hasWebApp = card.replyMarkup.inline_keyboard.flat().some((b) => "web_app" in b && b.web_app?.url.includes("/owner-app?tab=orders"));
  assert.equal(hasWebApp, true);
});

test("edit-in-place navigation, status pin, and owner-gated inline search work end-to-end", async () => {
  const apiCalls: Array<{ method: string; payload: any }> = [];
  const reads: OwnerReads = {
    orders: async () => [
      {
        kind: "booking",
        id: "bk-12345678-abcd",
        ref: "BK-777",
        status: "paid",
        label: "Private call",
        amount_minor: 12000,
        currency: "USD",
        customer: "k***@example.com",
        created_at: "2026-12-03T10:00:00Z",
        updated_at: "2026-12-03T10:00:00Z",
      },
    ],
    orderDetail: async (_id, kind, id) => ({
      kind,
      id,
      ref: "BK-777",
      status: "paid",
      label: "Private call",
      amount_minor: 12000,
      currency: "USD",
      customer: "k***@example.com",
      created_at: "2026-12-03T10:00:00Z",
      updated_at: "2026-12-03T10:00:00Z",
      facts: { slot: "2026-12-04 18:00" },
    }),
    stuck: async () => ({ thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 }, counts: { bookings: 0, customs: 0, physical: 0 }, items: [] }),
    digest: async (_id, period) => ({ period, paid: { count: 0, revenue: [] }, by_kind: [], new_subscriptions: 0, disputes_opened: 0, open_disputes: 0, failed_payments: 0, dead_letter_jobs: 0, stuck: { bookings: 0, customs: 0, physical: 0 } }),
    health: async () => ({ database_ok: true, dispute_table_ready: true, jobs_pending: 0, jobs_failed_24h: 0, oldest_pending_job_seconds: 0, webhooks_stuck: 0, failed_payments_15m: 0, open_disputes: 0, owner_push_enabled: true, owner_push_configured: true }),
    siteReady: async () => true,
  };
  const ownerMode: OwnerModeStore = { isClient: async () => false, setClient: async () => undefined };
  const bot = createClientBot({
    token: "123456:TEST",
    ownerUserId: String(OWNER_ID),
    ownerUserIds: [String(OWNER_ID)],
    ownerReads: reads,
    ownerMode,
    ownerCards: { publicBaseUrl: "https://bot.example.com", isChatRegistered: async () => true },
    clientStart: async () => undefined,
  });
  bot.botInfo = { id: 123456, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: true, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false } as any;
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: true } as any;
  });

  let uid = 1;
  // /start renders owner hub
  await bot.handleUpdate({
    update_id: uid++,
    message: {
      message_id: 10,
      date: 0,
      chat: { id: OWNER_ID, type: "private" },
      from: { id: OWNER_ID, is_bot: false, first_name: "D" },
      text: "/start",
      entities: [{ type: "bot_command", offset: 0, length: 6 }],
    },
  } as Update);
  const startMsg = apiCalls.find((c) => c.method === "sendMessage");
  assert.equal(startMsg?.payload.parse_mode, "HTML");
  assert.ok(startMsg?.payload.reply_markup.inline_keyboard.flat().some((b: any) => b.web_app?.url === "https://bot.example.com/owner-app"));

  // Callback drill-down to order detail + pin status
  apiCalls.length = 0;
  await bot.handleUpdate({
    update_id: uid++,
    callback_query: {
      id: "cb1",
      from: { id: OWNER_ID, is_bot: false, first_name: "D" },
      chat_instance: "ci",
      data: "ov:od:b:bk-12345678-abcd:ba0",
      message: { message_id: 10, date: 0, chat: { id: OWNER_ID, type: "private" }, text: "hub" },
    },
  } as Update);
  const detailEdit = apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(detailEdit?.payload.text.includes("BK-777"));
  assert.ok(detailEdit?.payload.text.includes("<blockquote expandable>"));

  apiCalls.length = 0;
  await bot.handleUpdate({
    update_id: uid++,
    callback_query: {
      id: "cb2",
      from: { id: OWNER_ID, is_bot: false, first_name: "D" },
      chat_instance: "ci",
      data: "ov:pin",
      message: { message_id: 10, date: 0, chat: { id: OWNER_ID, type: "private" }, text: "status" },
    },
  } as Update);
  assert.ok(apiCalls.some((c) => c.method === "pinChatMessage" && c.payload.message_id === 10));

  // Inline query: non-owner gets empty personal result; owner gets matching order
  apiCalls.length = 0;
  await bot.handleUpdate({
    update_id: uid++,
    inline_query: {
      id: "iq1",
      from: { id: OTHER_ID, is_bot: false, first_name: "S" },
      query: "BK-777",
      offset: "",
    },
  } as Update);
  const nonOwnerIq = apiCalls.find((c) => c.method === "answerInlineQuery");
  assert.deepEqual(nonOwnerIq?.payload.results, []);
  assert.equal(nonOwnerIq?.payload.is_personal, true);

  apiCalls.length = 0;
  await bot.handleUpdate({
    update_id: uid++,
    inline_query: {
      id: "iq2",
      from: { id: OWNER_ID, is_bot: false, first_name: "D" },
      query: "BK-777",
      offset: "",
    },
  } as Update);
  const ownerIq = apiCalls.find((c) => c.method === "answerInlineQuery");
  assert.equal(ownerIq?.payload.results.length, 1);
  assert.ok(ownerIq?.payload.results[0].title.includes("BK-777"));
});

test("applyOwnerBotProfile scopes owner commands and Mini App menu strictly to allowlisted owner chats", async () => {
  const apiCalls: Array<{ method: string; payload: any }> = [];
  const fakeBot = {
    api: {
      setMyCommands: async (commands: unknown, opts: unknown) => {
        apiCalls.push({ method: "setMyCommands", payload: { commands, opts } });
        return true;
      },
      setChatMenuButton: async (opts: unknown) => {
        apiCalls.push({ method: "setChatMenuButton", payload: opts });
        return true;
      },
    },
  } as any;

  const res = await applyOwnerBotProfile(fakeBot, {
    publicBaseUrl: "https://bot.example.com",
    ownerUserIds: [String(OWNER_ID)],
  });
  assert.equal(res.commandsApplied, true);
  assert.equal(res.ownerScopes, 1);
  assert.equal(res.menuButtonApplied, 1);

  const defaultCmds = apiCalls.find((c) => c.method === "setMyCommands" && c.payload.opts.scope.type === "default");
  assert.deepEqual(defaultCmds?.payload.commands, CLIENT_COMMANDS);
  const ownerCmds = apiCalls.find((c) => c.method === "setMyCommands" && c.payload.opts.scope.type === "chat");
  assert.equal(ownerCmds?.payload.opts.scope.chat_id, OWNER_ID);
  assert.deepEqual(ownerCmds?.payload.commands, OWNER_COMMANDS);
  const ownerMenu = apiCalls.find((c) => c.method === "setChatMenuButton" && c.payload.chat_id === OWNER_ID);
  assert.equal(ownerMenu?.payload.menu_button.type, "web_app");
  assert.equal(ownerMenu?.payload.menu_button.web_app.url, "https://bot.example.com/owner-app");
});

test("handleOwnerDialogue streams drafts and updates reactions when Telegram API supports them", async () => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const deps: OwnerDialogueDeps = {
    enabled: true,
    ownerAllowlist: [String(OWNER_ID)],
    quota: async () => true,
    model: async () => ({ content: { role: "model", parts: [{ text: "Всё готово." }] }, text: "Всё готово.", calls: [] }),
    tools: {
      reads: {} as any,
      drafts: {} as any,
    },
  };
  const ctx = {
    from: { id: OWNER_ID, is_bot: false },
    chat: { id: OWNER_ID, type: "private" },
    message: { message_id: 77 },
    api: {
      sendChatAction: async (...args: unknown[]) => { calls.push({ method: "sendChatAction", args }); return true; },
      setMessageReaction: async (...args: unknown[]) => { calls.push({ method: "setMessageReaction", args }); return true; },
      sendMessageDraft: async (...args: unknown[]) => { calls.push({ method: "sendMessageDraft", args }); return true; },
    },
    reply: async (text: string) => { calls.push({ method: "reply", args: [text] }); },
  } as any;

  await handleOwnerDialogue(ctx, "Как дела?", deps);
  assert.ok(calls.some((c) => c.method === "setMessageReaction" && JSON.stringify(c.args).includes("👀")));
  assert.ok(calls.some((c) => c.method === "sendMessageDraft"));
  assert.ok(calls.some((c) => c.method === "reply" && c.args[0] === "Всё готово."));
  assert.ok(calls.some((c) => c.method === "setMessageReaction" && JSON.stringify(c.args).includes("👍")));
});
