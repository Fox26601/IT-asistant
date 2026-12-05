import assert from "node:assert/strict";
import { test } from "node:test";
import type { Update } from "grammy/types";
import { createClientBot, type OwnerReads } from "../messaging/telegram.js";
import type { OwnerModeStore } from "../messaging/ownerMode.js";
import type { OwnerWriteDeps } from "./actionCallbacks.js";
import {
  takedownCallbackData,
  type OwnerModerationDeps,
} from "./moderationFlow.js";
import {
  OwnerApiError,
  fetchModerationQueue,
  fetchPendingCreators,
  ownerApiErrorText,
  type CreatorList,
  type ModerationQueue,
} from "./ownerApi.js";

const OWNER_ID = 390914758;
const OTHER_ID = 555000111;
const BOT_ID = 123456;
const REPORT_ID = "9f1c2d3e-aaaa-4bbb-8ccc-0123456789ab";
const CREATOR_ID = "5a1c2d3e-aaaa-4bbb-8ccc-0123456789cd";

const QUEUE: ModerationQueue = {
  pending: 2,
  actions_enabled: true,
  items: [
    {
      id: REPORT_ID,
      status: "pending",
      version: 1,
      reason: "spam",
      detail: "mail me at victim@example.com\u0007 now",
      reporter: "r***@example.com",
      created_at: "2026-12-03T10:00:00Z",
      content_id: "c-1",
      content_title: "Some video",
      content_kind: "video",
      content_published: true,
      creator_slug: "alice",
      can_takedown: true,
      buttons: [
        { label: "✅ Решено", token: "oa:resolve_tok_000000000001", action: "report.resolve" },
        { label: "🚫 Отклонить", token: "oa:dismiss_tok_000000000001", action: "report.dismiss" },
      ],
    },
    {
      id: "00000000-aaaa-4bbb-8ccc-0123456789ff",
      status: "pending",
      version: 1,
      reason: "other",
      created_at: "2026-12-03T10:05:00Z",
      content_published: false,
      can_takedown: false,
      buttons: [
        { label: "✅ Решено", token: "oa:resolve_tok_000000000002", action: "report.resolve" },
      ],
    },
  ],
};

const CREATORS_PENDING: CreatorList = {
  state: "pending",
  total: 2,
  actions_enabled: true,
  items: [
    {
      id: CREATOR_ID,
      slug: "bob",
      display_name: "Bob",
      enabled: false,
      version: 1,
      kyc_verified: false,
      created_at: "2026-12-03T09:00:00Z",
      admin_path: "/admin?tab=creators&creator_search=bob#admin-creator-11111111-1111-1111-1111-111111111111",
      approve_blocked: "kyc_required",
      owner: "b***@example.com",
      buttons: [
        { label: "✅ KYC подтверждён", token: "oa:kyc_verify_tok_00000000001", action: "creator.kyc_verify" },
        { label: "🔎 На проверке", token: "oa:kyc_review_tok_00000000001", action: "creator.kyc_review" },
        { label: "✉️ Напомнить", token: "oa:kyc_remind_tok_00000000001", action: "creator.kyc_remind" },
        { label: "🚫 Отклонить", token: "oa:kyc_reject_tok_00000000001", action: "creator.reject" },
      ],
    },
    {
      id: "7b1c2d3e-aaaa-4bbb-8ccc-0123456789ee",
      slug: "carol",
      display_name: "Carol",
      enabled: false,
      version: 2,
      kyc_verified: true,
      kyc_verified_at: "2026-12-02T09:00:00Z",
      created_at: "2026-12-03T09:00:00Z",
      buttons: [{ label: "✅ Активировать", token: "oa:approve_tok_0000000001", action: "creator.approve" }],
    },
  ],
};

const CREATORS_ENABLED: CreatorList = {
  state: "enabled",
  total: 1,
  actions_enabled: true,
  items: [
    {
      id: CREATOR_ID,
      slug: "dave",
      display_name: "Dave",
      enabled: true,
      version: 3,
      kyc_verified: true,
      created_at: "2026-12-03T09:00:00Z",
      buttons: [{ label: "⛔ Отключить", token: "oa:disable_tok_00000000001", action: "creator.disable" }],
    },
  ],
};

type Opts = {
  assistantEnabled?: boolean;
  queue?: ModerationQueue;
  rateAllowed?: boolean;
  stepError?: OwnerApiError;
  executeError?: OwnerApiError;
};

function harness(opts: Opts = {}) {
  const calls: string[] = [];
  const apiCalls: Array<{ method: string; payload: any }> = [];
  const issued: Array<{ action: string; object_id?: string; payload?: Record<string, unknown> }> = [];
  const enabled = opts.assistantEnabled ?? true;

  const moderation: OwnerModerationDeps = {
    assistantEnabled: enabled,
    queue: async (id, limit) => {
      calls.push(`queue:${id}:${limit}`);
      return opts.queue ?? QUEUE;
    },
    creators: async (id, state, limit) => {
      calls.push(`creators:${id}:${state}:${limit}`);
      return state === "enabled" ? CREATORS_ENABLED : CREATORS_PENDING;
    },
    issue: async (id, input) => {
      calls.push(`issue:${id}:${input.action}`);
      issued.push({ action: input.action, object_id: input.object_id, payload: input.payload });
      return { ok: true, token: "oa:takedown_step1_tok_000001", step: 1, requires_confirm: true, expires_at: "2026-12-03T11:00:00Z" };
    },
    step: async (id, tok, idem) => {
      calls.push(`step:${id}:${tok}:${idem ?? ""}`);
      if (opts.stepError) throw opts.stepError;
      return {
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "oa:takedown_confirm_tok_0001",
        action: "report.takedown",
        object_type: "content_report",
        object_id: REPORT_ID,
        expected_status: "pending",
        preview: { summary: "reason: spam | content: Some video | note: bad" },
      };
    },
    checkRateLimit: opts.rateAllowed === undefined ? undefined : async () => opts.rateAllowed!,
    adminBaseUrl: "https://site.example.com",
  };

  const writes: OwnerWriteDeps = {
    assistantEnabled: enabled,
    intake: async () => ({ bookings: { paused: false }, customs: { paused: false } }) as any,
    issue: async () => {
      throw new Error("writes.issue must not be used by moderation");
    },
    step: async (id, tok, idem) => {
      calls.push(`wstep:${id}:${tok}:${idem ?? ""}`);
      if (opts.stepError) throw opts.stepError;
      if (tok.startsWith("oa:dismiss_tok")) {
        return { ok: true, executed: true, action: "report.dismiss", object_type: "content_report", object_id: REPORT_ID, status: "dismissed", version: 2 };
      }
      if (tok.startsWith("oa:approve_tok")) {
        return {
          ok: true,
          executed: false,
          needs_confirm: true,
          confirm_token: "oa:approve_confirm_tok_001",
          action: "creator.approve",
          object_type: "creator_profile",
          object_id: CREATOR_ID,
          expected_status: "disabled",
          preview: { summary: "@carol (Carol) | kyc: verified" },
        };
      }
      if (tok.startsWith("oa:kyc_verify_tok")) {
        return {
          ok: true,
          executed: false,
          needs_confirm: true,
          confirm_token: "oa:kyc_verify_confirm_tok_01",
          action: "creator.kyc_verify",
          object_type: "creator_profile",
          object_id: CREATOR_ID,
          expected_status: "disabled",
          preview: { summary: "@bob (Bob) | kyc: missing" },
        };
      }
      throw new Error(`unexpected token ${tok}`);
    },
    execute: async (id, tok, idem) => {
      calls.push(`execute:${id}:${tok}:${idem ?? ""}`);
      if (opts.executeError) throw opts.executeError;
      if (tok.startsWith("oa:takedown_confirm")) {
        return { ok: true, executed: true, action: "report.takedown", object_type: "content_report", object_id: REPORT_ID, status: "takedown", version: 2 };
      }
      if (tok.startsWith("oa:kyc_verify_confirm")) {
        return {
          ok: true,
          executed: true,
          action: "creator.kyc_verify",
          object_type: "creator_profile",
          object_id: CREATOR_ID,
          status: "disabled",
          version: 2,
          next_actions: [{ label: "✅ Активировать", token: "oa:approve_tok_0000000001", action: "creator.approve" }],
        };
      }
      return { ok: true, executed: true, action: "creator.approve", object_type: "creator_profile", object_id: CREATOR_ID, status: "enabled", version: 2 };
    },
    checkRateLimit: opts.rateAllowed === undefined ? undefined : async () => opts.rateAllowed!,
  };

  const reads: OwnerReads = {
    orders: async () => [],
    stuck: async () => ({}) as any,
    digest: async () => ({}) as any,
    health: async () => ({}) as any,
    siteReady: async () => true,
  };
  const ownerMode: OwnerModeStore = { isClient: async () => false, setClient: async () => undefined };
  const fallthrough: string[] = [];
  const bot = createClientBot({
    token: "123456:TEST",
    ownerUserId: String(OWNER_ID),
    ownerUserIds: [String(OWNER_ID)],
    ownerMode,
    ownerReads: reads,
    ownerWrites: writes,
    ownerModeration: moderation,
    clientTurn: async (_ctx, text) => {
      fallthrough.push(text);
    },
    clientStart: async () => undefined,
  });
  bot.botInfo = { id: BOT_ID, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false } as any;
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: true } as any;
  });

  let updateId = 1;
  const chat = (fromId: number, type: "private" | "group") => ({
    id: type === "private" ? fromId : -1009,
    type,
  });
  const cb = (fromId: number, data: string, type: "private" | "group" = "private", text = "card") =>
    bot.handleUpdate({
      update_id: updateId++,
      callback_query: {
        id: `cb_${updateId}`,
        from: { id: fromId, is_bot: false, first_name: "U" },
        chat_instance: "ci",
        data,
        message: { message_id: 10, date: 0, chat: chat(fromId, type), text },
      },
    } as Update);
  const cmd = (fromId: number, text: string, type: "private" | "group" = "private") =>
    bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date: 0,
        chat: chat(fromId, type),
        from: { id: fromId, is_bot: false, first_name: "U" },
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
      },
    } as Update);
  const reply = (fromId: number, text: string, promptText: string, promptFrom = BOT_ID) =>
    bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date: 0,
        chat: chat(fromId, "private"),
        from: { id: fromId, is_bot: false, first_name: "U" },
        text,
        reply_to_message: {
          message_id: 5,
          date: 0,
          chat: chat(fromId, "private"),
          from: { id: promptFrom, is_bot: promptFrom === BOT_ID, first_name: "B" },
          text: promptText,
        },
      },
    } as Update);

  return { calls, apiCalls, issued, fallthrough, cb, cmd, reply };
}

const sends = (h: ReturnType<typeof harness>) => h.apiCalls.filter((c) => c.method === "sendMessage");

test("moderation and creators commands ignore non-owners, groups and bots with zero site calls", async () => {
  const h = harness();
  for (const c of ["/moderation", "/creators", "/takedown " + REPORT_ID + " spam content"]) {
    await h.cmd(OTHER_ID, c);
    await h.cmd(OWNER_ID, c, "group");
  }
  await h.cb(OTHER_ID, `omt:${REPORT_ID}`);
  await h.cb(OWNER_ID, `omt:${REPORT_ID}`, "group");
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.apiCalls, []);
});

test("/moderation renders sanitized paginated card with site buttons plus takedown only where allowed", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/moderation");
  assert.deepEqual(h.calls, [`queue:${OWNER_ID}:10`]);
  const msgs = sends(h);
  assert.equal(msgs.length, 1);

  const first = msgs[0].payload;
  assert.ok(first.text.includes("Жалобы в очереди: 2"));
  assert.ok(first.text.includes("(1/2)"));
  assert.ok(first.text.includes("Причина:</b> spam"));
  assert.ok(first.text.includes("v***@example.com"), "reporter-supplied email is masked");
  assert.ok(!first.text.includes("victim@example.com"));
  assert.ok(!first.text.includes("\u0007"));
  assert.ok(first.text.includes("https://site.example.com/admin?tab=reports"));
  const rows = first.reply_markup.inline_keyboard;
  assert.equal(rows[0][0].callback_data, "oa:resolve_tok_000000000001");
  assert.equal(rows[0][1].callback_data, "oa:dismiss_tok_000000000001");
  assert.equal(rows[1][0].callback_data, `omt:${REPORT_ID}`);
  assert.equal(rows[1][0].style, "danger");
  for (const row of rows) for (const b of row) if (b.callback_data) assert.ok(Buffer.byteLength(b.callback_data) <= 64);

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "ov:m:1");
  const edit = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(edit?.payload.text.includes("(2/2)"));
  const secondRows = edit?.payload.reply_markup.inline_keyboard;
  assert.ok(!secondRows.flat().some((b: any) => String(b.callback_data || "").startsWith("omt:")), "no takedown button without content");
});

test("/moderation without write access shows view-only cards and empty queue message", async () => {
  const viewOnly = harness({ queue: { ...QUEUE, actions_enabled: false } });
  await viewOnly.cmd(OWNER_ID, "/moderation");
  const msgs = sends(viewOnly);
  assert.ok(msgs[0].payload.text.includes("OWNER_WRITE_ENABLED=false"));
  const viewOnlyCbs = msgs[0].payload.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data).filter(Boolean);
  assert.ok(!viewOnlyCbs.some((d: string) => d.startsWith("oa:") || d.startsWith("omt:")));

  const off = harness({ assistantEnabled: false });
  await off.cmd(OWNER_ID, "/moderation");
  assert.ok(sends(off)[0].payload.text.includes("OWNER_ASSISTANT_ENABLED=false"));
  const offCbs = sends(off)[0].payload.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data).filter(Boolean);
  assert.ok(!offCbs.some((d: string) => d.startsWith("oa:") || d.startsWith("omt:")));

  const empty = harness({ queue: { pending: 0, items: [], actions_enabled: true } });
  await empty.cmd(OWNER_ID, "/moderation");
  assert.equal(sends(empty)[0].payload.text, "Жалоб в очереди нет.");
});

test("report.dismiss is 1-step and updates the card", async () => {
  const h = harness();
  await h.cb(OWNER_ID, "oa:dismiss_tok_000000000001");
  assert.ok(h.calls.some((c) => c.startsWith(`wstep:${OWNER_ID}:oa:dismiss_tok_000000000001:tgstep:`)));
  const edit = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(edit?.payload.text.includes("Жалоба отклонена"));
  assert.ok(edit?.payload.text.includes("жалоба …"));
  assert.deepEqual(edit?.payload.reply_markup.inline_keyboard, []);
});

test("takedown button asks for a reason with force-reply and does not touch the site", async () => {
  const h = harness();
  await h.cb(OWNER_ID, `omt:${REPORT_ID}`);
  assert.deepEqual(h.calls, []);
  const prompt = sends(h)[0].payload;
  assert.equal(prompt.reply_markup.force_reply, true);
  assert.ok(prompt.text.includes(`ref:${REPORT_ID}`));

  const bad = harness();
  await bad.cb(OWNER_ID, "omt:bad id!");
  assert.equal(sends(bad).length, 0);
  assert.equal(bad.apiCalls.find((c) => c.method === "answerCallbackQuery")?.payload.show_alert, true);
});

test("takedown reply flow: reason is mandatory, 2-step confirm, execute uses tgexec key", async () => {
  const h = harness();
  await h.cb(OWNER_ID, `omt:${REPORT_ID}`);
  const promptText = sends(h)[0].payload.text as string;
  h.apiCalls.length = 0;

  await h.reply(OWNER_ID, "ok", promptText);
  assert.equal(h.issued.length, 0, "too-short reason never reaches the site");
  assert.ok(sends(h)[0].payload.text.includes("Причина не принята"));

  h.apiCalls.length = 0;
  await h.reply(OWNER_ID, "x".repeat(301), promptText);
  assert.equal(h.issued.length, 0);

  h.apiCalls.length = 0;
  await h.reply(OWNER_ID, "  Copyright   violation  ", promptText);
  assert.equal(h.issued.length, 1);
  assert.equal(h.issued[0].action, "report.takedown");
  assert.equal(h.issued[0].object_id, REPORT_ID);
  assert.deepEqual(h.issued[0].payload, { reason: "Copyright violation" });
  assert.ok(h.calls.some((c) => c.startsWith(`step:${OWNER_ID}:oa:takedown_step1_tok_000001:tgstep:rt:`)));
  assert.deepEqual(h.fallthrough, [], "reply is not forwarded to the dialogue");

  const confirm = sends(h)[0].payload;
  assert.ok(confirm.text.includes("Снять контент и закрыть жалобу"));
  assert.ok(confirm.text.includes("Причина: Copyright violation"));
  assert.equal(confirm.reply_markup.inline_keyboard[0][0].callback_data, "oa2:oa:takedown_confirm_tok_0001");
  assert.equal(confirm.reply_markup.inline_keyboard[0][1].callback_data, "oa_cancel");
  assert.equal(h.calls.filter((c) => c.startsWith("execute:")).length, 0, "nothing executes before confirmation");

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "oa2:oa:takedown_confirm_tok_0001", "private", confirm.text);
  assert.ok(h.calls.some((c) => c.startsWith(`execute:${OWNER_ID}:oa:takedown_confirm_tok_0001:tgexec:`)));
  const done = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(done?.payload.text.includes("Контент снят"));
});

test("takedown reply from non-owner, to a foreign message or to a user message is not accepted", async () => {
  const h = harness();
  const prompt = `🗑 Снять контент по жалобе …89ab\nref:${REPORT_ID}`;
  await h.reply(OTHER_ID, "some reason", prompt);
  await h.reply(OWNER_ID, "some reason", prompt, OWNER_ID);
  await h.reply(OWNER_ID, "some reason", "just chatting\nref:" + REPORT_ID);
  assert.equal(h.issued.length, 0);
  assert.deepEqual(h.calls, []);
});

test("takedown reply honours kill-switches and rate limit", async () => {
  const prompt = `🗑 Снять контент по жалобе …89ab\nref:${REPORT_ID}`;
  const off = harness({ assistantEnabled: false });
  await off.reply(OWNER_ID, "valid reason", prompt);
  assert.equal(off.issued.length, 0);
  assert.ok(sends(off)[0].payload.text.includes("OWNER_ASSISTANT_ENABLED=false"));

  const limited = harness({ rateAllowed: false });
  await limited.reply(OWNER_ID, "valid reason", prompt);
  assert.equal(limited.issued.length, 0);
  assert.ok(sends(limited)[0].payload.text.includes("Слишком много"));
  await limited.cb(OWNER_ID, `omt:${REPORT_ID}`);
  assert.equal(sends(limited).length, 1);
});

test("takedown reply surfaces site errors as Russian text", async () => {
  const prompt = `🗑 Снять контент по жалобе …89ab\nref:${REPORT_ID}`;
  const h = harness({ stepError: new OwnerApiError("write_disabled", 503, "write_disabled") });
  await h.reply(OWNER_ID, "valid reason", prompt);
  assert.ok(sends(h)[0].payload.text.includes("OWNER_WRITE_ENABLED=false"));
});

test("/takedown command needs id and reason, then goes through the same 2-step", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/takedown");
  await h.cmd(OWNER_ID, `/takedown ${REPORT_ID}`);
  await h.cmd(OWNER_ID, `/takedown ${REPORT_ID} no`);
  assert.equal(h.issued.length, 0);

  await h.cmd(OWNER_ID, `/takedown ${REPORT_ID} illegal content`);
  assert.equal(h.issued.length, 1);
  assert.deepEqual(h.issued[0].payload, { reason: "illegal content" });
  const confirm = sends(h).at(-1)!.payload;
  assert.equal(confirm.reply_markup.inline_keyboard[0][0].callback_data, "oa2:oa:takedown_confirm_tok_0001");
});

test("/creators lists pending creators in a paginated card; KYC actions without mark, approve after KYC", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/creators");
  assert.deepEqual(h.calls, [`creators:${OWNER_ID}:pending:10`]);
  const msgs = sends(h);
  assert.equal(msgs.length, 1);
  const bob = msgs[0].payload;
  assert.ok(bob.text.includes("(1/2)"));
  assert.ok(bob.text.includes("KYC: ❌"));
  assert.ok(bob.text.includes("Активация недоступна без KYC"));
  assert.ok(bob.text.includes("b***@example.com") || bob.text.includes("tg-spoiler"));
  const bobRow = bob.reply_markup.inline_keyboard.flat();
  const bobCbs = bobRow.map((b: any) => b.callback_data).filter(Boolean);
  assert.ok(bobCbs.includes("oa:kyc_verify_tok_00000000001"));
  assert.ok(bobCbs.includes("oa:kyc_reject_tok_00000000001"));
  assert.ok(!bobCbs.includes("oa:approve_tok_0000000001"));
  assert.ok(bobRow.some((b: any) => typeof b.url === "string" && b.url.includes("/admin?tab=creators&creator_search=bob")));

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "ov:c:p:1");
  const edit = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(edit?.payload.text.includes("(2/2)"));
  assert.ok(edit?.payload.text.includes("KYC: ✅"));
  assert.ok(edit?.payload.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === "oa:approve_tok_0000000001"));
});

test("/creators active shows disable buttons and rejects unknown arguments", async () => {
  const h = harness();
  await h.cmd(OWNER_ID, "/creators active");
  assert.deepEqual(h.calls, [`creators:${OWNER_ID}:enabled:10`]);
  assert.ok(sends(h)[0].payload.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === "oa:disable_tok_00000000001"));

  const bad = harness();
  await bad.cmd(OWNER_ID, "/creators everything");
  assert.deepEqual(bad.calls, []);
  assert.ok(sends(bad)[0].payload.text.includes("Использование"));
});

test("creator.kyc_verify confirm shows Activate follow-up button", async () => {
  const h = harness();
  await h.cb(OWNER_ID, "oa:kyc_verify_tok_00000000001");
  const prompt = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(prompt?.payload.text.includes("Отметить KYC как подтверждённый"));
  assert.equal(prompt?.payload.reply_markup.inline_keyboard[0][0].callback_data, "oa2:oa:kyc_verify_confirm_tok_01");

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "oa2:oa:kyc_verify_confirm_tok_01");
  const done = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(done?.payload.text.includes("KYC отмечен как подтверждённый"));
  assert.ok(
    done?.payload.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === "oa:approve_tok_0000000001")
  );
});

test("creator.approve goes through 2-step confirm and reports done", async () => {
  const h = harness();
  await h.cb(OWNER_ID, "oa:approve_tok_0000000001");
  const prompt = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(prompt?.payload.text.includes("Активировать креатора"));
  assert.ok(prompt?.payload.text.includes("Креатор: …"));
  assert.ok(prompt?.payload.text.includes("kyc: verified"));
  assert.equal(prompt?.payload.reply_markup.inline_keyboard[0][0].callback_data, "oa2:oa:approve_confirm_tok_001");

  h.apiCalls.length = 0;
  await h.cb(OWNER_ID, "oa2:oa:approve_confirm_tok_001");
  const done = h.apiCalls.find((c) => c.method === "editMessageText");
  assert.ok(done?.payload.text.includes("Креатор активирован"));
});

test("kyc_required from the site is shown as a clear in-bot alert", async () => {
  const h = harness({ executeError: new OwnerApiError("kyc_required", 409, "kyc_required") });
  await h.cb(OWNER_ID, "oa2:oa:approve_confirm_tok_001");
  const alert = h.apiCalls.find((c) => c.method === "answerCallbackQuery");
  assert.equal(alert?.payload.show_alert, true);
  assert.ok(String(alert?.payload.text).includes("KYC"));
  assert.equal(h.apiCalls.filter((c) => c.method === "editMessageText").length, 0);
});

test("replayed confirm is reported as already executed", async () => {
  const h = harness({ executeError: new OwnerApiError("already_consumed", 409, "already_consumed") });
  await h.cb(OWNER_ID, "oa2:oa:takedown_confirm_tok_0001");
  const alert = h.apiCalls.find((c) => c.method === "answerCallbackQuery");
  assert.ok(String(alert?.payload.text).includes("уже выполнено"));
});

test("foreign-owner token (403 from site) is reported as auth failure", async () => {
  const h = harness({ stepError: new OwnerApiError("auth", 403, "forbidden") });
  await h.cb(OWNER_ID, "oa:dismiss_tok_000000000001");
  const alert = h.apiCalls.find((c) => c.method === "answerCallbackQuery");
  assert.ok(String(alert?.payload.text).includes("OWNER_API_SECRET"));
});

test("takedownCallbackData stays within the callback_data limit and rejects odd ids", () => {
  const data = takedownCallbackData(REPORT_ID);
  assert.equal(data, `omt:${REPORT_ID}`);
  assert.ok(Buffer.byteLength(data!) <= 64);
  assert.equal(takedownCallbackData("short"), null);
  assert.equal(takedownCallbackData("has space in the id 123456"), null);
  assert.equal(takedownCallbackData("x".repeat(60)), null);
});

test("owner api client maps kyc_required and normalizes moderation payloads", async () => {
  const deps = {
    secret: "s".repeat(32),
    baseUrl: "https://site.example.com",
    fetchImpl: (async (url: URL | string) => {
      const u = String(url);
      if (u.includes("/moderation/queue")) {
        return new Response(JSON.stringify({ ok: true, pending: 1, items: [{ id: "a" }], actions_enabled: true }), { status: 200 });
      }
      if (u.includes("/creators/pending")) {
        assert.ok(u.includes("state=enabled"));
        return new Response(JSON.stringify({ ok: true, state: "enabled", total: 1, items: [{ id: "b" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: false, error: "kyc_required" }), { status: 409 });
    }) as typeof fetch,
  };
  const q = await fetchModerationQueue("1", 5, deps);
  assert.equal(q.pending, 1);
  assert.equal(q.actions_enabled, true);
  const c = await fetchPendingCreators("1", "enabled", 5, deps);
  assert.equal(c.state, "enabled");
  assert.equal(c.actions_enabled, false);

  const err = new OwnerApiError("kyc_required", 409, "kyc_required");
  assert.ok(ownerApiErrorText(err).includes("KYC"));
});
