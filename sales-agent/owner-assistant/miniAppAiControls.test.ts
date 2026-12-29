import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { Hono } from "hono";
import { mountMiniAppRoutes, type MiniAppDeps } from "./miniAppRoutes.js";
import {
  isEscalationId,
  runMiniAppEscalationAction,
  sanitizeRuleSnapshot,
} from "./miniAppAiActions.js";
import { buildEscalationNotifyKeyboard } from "./escalationCards.js";
import { buildAiControlView, buildOwnerHomeView } from "./cardsView.js";
import { renderOwnerMiniAppHtml } from "./miniAppHtml.js";
import { memoryAiCbStore, bindCb } from "./aiOpaqueTokens.js";
import type { AiEscalation } from "./aiOwnerApi.js";

const BOT_TOKEN = "987654:TEST_BOT_TOKEN_FOR_AI_CONTROLS";
const OWNER_ID = 390914758;
const NOW_SEC = 1_796_300_000;
const ESC_ID = "aa4f8e55-3291-4ea5-af74-345ee6288bb9";

function signInitData(fields: Record<string, string>): string {
  const pairs = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const check = pairs.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(BOT_TOKEN, "utf8").digest();
  const hash = createHmac("sha256", secretKey).update(check, "utf8").digest("hex");
  const sp = new URLSearchParams();
  for (const [k, v] of pairs) sp.set(k, v);
  sp.set("hash", hash);
  return sp.toString();
}

const baseEsc = (over: Partial<AiEscalation> = {}): AiEscalation => ({
  id: ESC_ID,
  status: "open",
  question: "Can we custom for $40?",
  topic: "price",
  context_excerpt: "",
  proposed_answer: "See the menu on site.",
  answer_text: "",
  priority: 1,
  occurrences: 1,
  last_seen_at: "2026-12-07T09:00:00Z",
  human_active: false,
  kind: "normal",
  snooze_until: null,
  muted_until: null,
  awaiting_redraft: false,
  resolved_reason: "",
  ...over,
});

test("escalation id validation + rule snapshot sanitize", () => {
  assert.equal(isEscalationId(ESC_ID), true);
  assert.equal(isEscalationId("ESC-288bb9"), false);
  const snap = sanitizeRuleSnapshot({
    name: "Refund→human",
    priority: 100,
    enabled: true,
    dry_run: true,
    stop_processing: true,
    match: { money_like: true },
    actions: { force_human: true },
  });
  assert.ok(snap);
  assert.equal(snap!.name, "Refund→human");
  assert.equal(snap!.actions.force_human, true);
  assert.equal(sanitizeRuleSnapshot({}), null);
});

test("runMiniAppEscalationAction approve + money confirm gate", async () => {
  const calls: string[] = [];
  const esc = baseEsc({ question: "I want a refund", priority: 0 });
  const deps = {
    detail: async () => esc,
    runAction: async (_o: string, name: string) => {
      calls.push(name);
    },
  };
  const gated = await runMiniAppEscalationAction(
    String(OWNER_ID),
    ESC_ID,
    { action: "approve" },
    deps
  );
  assert.equal(gated.ok, true);
  if (gated.ok) assert.equal(gated.executed, false);
  assert.deepEqual(calls, []);

  const done = await runMiniAppEscalationAction(
    String(OWNER_ID),
    ESC_ID,
    { action: "approve", confirm: true },
    deps
  );
  assert.equal(done.ok, true);
  if (done.ok) assert.equal(done.executed, true);
  assert.ok(calls.includes("ai.escalation.approve"));
});

test("Mini App HTML ships escalation action buttons (no slash hint)", () => {
  const html = renderOwnerMiniAppHtml();
  assert.ok(!html.includes("в боте: /escalation"), "slash-command hint removed");
  assert.ok(html.includes("/webapp/api/ai/escalations/"), "detail/action API paths");
  assert.ok(html.includes("loadAiEscalationDetail"), "drawer loads detail route");
  assert.ok(html.includes("esc.visitor_request"), "drawer reads visitor_request");
  assert.ok(html.includes("esc.model_reply"), "drawer reads model_reply");
  assert.ok(html.includes("Открыть полностью"), "full stored text control");
  assert.ok(html.includes("Approve") || html.includes("✅ Approve"));
  assert.ok(html.includes("Handoff") || html.includes("👤 Handoff"));
  assert.ok(html.includes("Правила AI"));
  assert.ok(html.includes("/webapp/api/ai/rules"));
});

test("owner home exposes Управление AI entry; notify keyboard binds oe tokens", async () => {
  const home = buildOwnerHomeView({ registered: true, publicBaseUrl: "https://bot.example.com" });
  assert.ok(JSON.stringify(home.replyMarkup).includes("ov:ai"));
  const ai = buildAiControlView({ publicBaseUrl: "https://bot.example.com" });
  assert.ok(JSON.stringify(ai.replyMarkup).includes("oe:home"));
  assert.ok(JSON.stringify(ai.replyMarkup).includes("or:home"));

  const store = memoryAiCbStore();
  const bind = async (payload: Record<string, unknown>) => {
    const { data } = await bindCb(store, {
      kind: "esc",
      ownerId: String(OWNER_ID),
      payload,
    });
    return data;
  };
  const kb = await buildEscalationNotifyKeyboard(bind, ESC_ID, {
    publicBaseUrl: "https://bot.example.com",
  });
  const raw = JSON.stringify(kb);
  assert.ok(raw.includes("Approve") || raw.includes("✅"));
  assert.ok(raw.includes("oe:"));
});

test("Mini App AI escalation/rules action routes require owner auth and run actions", async () => {
  const calls: string[] = [];
  let esc = baseEsc();
  const app = new Hono();
  const mockDeps: Partial<MiniAppDeps> = {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    mailEnabled: true,
    nowSec: () => NOW_SEC,
    digest: async () => ({
      period: "daily",
      paid: { count: 0, revenue: [] },
      by_kind: [],
      new_subscriptions: 0,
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
    intake: async () => ({ bookings: { paused: false }, customs: { paused: false } }),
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
    aiEscalations: async () => ({ items: [esc], generatedAt: "" }),
    aiEscalationDetail: async () => esc,
    aiRules: async () => [],
    aiRuleDetail: async () => {
      throw new Error("none");
    },
    aiCreateDraft: async () => "11111111-1111-4111-8111-111111111111",
    aiUpdateDraft: async () => undefined,
    aiAudit: async () => ({ audit: [], rule_hits: [] }),
    aiRunAction: async (_o, name) => {
      calls.push(name);
      if (name === "ai.escalation.approve" || name === "ai.escalation.dismiss") {
        esc = { ...esc, status: name.includes("dismiss") ? "dismissed" : "answered" };
      }
    },
    orders: async () => [],
    issue: async () => ({
      ok: true,
      token: "t",
      step: 1,
      requires_confirm: false,
      expires_at: "",
    }),
    step: async () => ({ ok: true, executed: true }),
    execute: async () => ({
      ok: true,
      executed: true,
      action: "x",
      object_type: "y",
      object_id: "z",
      status: "ok",
    }),
  };
  mountMiniAppRoutes(app, mockDeps);
  const init = signInitData({
    auth_date: String(NOW_SEC - 10),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });

  const approve = await app.request(`/webapp/api/ai/escalations/${ESC_ID}/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": init },
    body: JSON.stringify({ action: "approve", confirm: true }),
  });
  assert.equal(approve.status, 200);
  const approveJson = (await approve.json()) as { ok: boolean; executed?: boolean; status?: string };
  assert.equal(approveJson.ok, true);
  assert.equal(approveJson.executed, true);
  assert.ok(calls.includes("ai.escalation.approve"));

  const rules = await app.request("/webapp/api/ai/rules", {
    headers: { "X-Telegram-Init-Data": init },
  });
  assert.equal(rules.status, 200);

  const unauth = await app.request(`/webapp/api/ai/escalations/${ESC_ID}/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "dismiss" }),
  });
  assert.equal(unauth.status, 401);
});
