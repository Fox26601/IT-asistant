import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Update } from "grammy/types";
import { createClientBot, type OwnerReads } from "../messaging/telegram.js";
import type { OwnerModeStore } from "../messaging/ownerMode.js";
import { createWebApp } from "../shared/http/webApp.js";
import { handleOwnerCallbackQuery, type OwnerWriteDeps } from "./actionCallbacks.js";
import { renderDisputeEvidence } from "./disputeRenderer.js";
import { formatOwnerEvent, type OutboundEvent } from "./eventFormat.js";
import {
  OwnerApiError,
  ownerApiErrorText,
  stepOwnerAction,
  type OwnerDisputeStatus,
} from "./ownerApi.js";

const OWNER_ID = 390914758;
const OTHER_ID = 555000111;
const DISPUTE_UUID = "11111111-2222-4333-8444-555555556666";
const RENDER_SECRET = "test-renderer-secret-32-chars-ok";
const SITE_BASE = "https://site.example.com";

test("renderer endpoint: rejects unauthorized and unconfigured secret", async () => {
  const unconfigured = createWebApp({
    renderEvidence: { secret: "", siteBaseUrl: SITE_BASE },
  });
  const res503 = await unconfigured.request("/internal/render-evidence", {
    method: "POST",
    headers: { "content-type": "application/json", "x-evidence-renderer-secret": RENDER_SECRET },
    body: JSON.stringify({ dispute_id: DISPUTE_UUID, evidence_view_url: `${SITE_BASE}/internal/disputes/${DISPUTE_UUID}/evidence-view?exp=9999999999&sig=abc` }),
  });
  assert.equal(res503.status, 503);

  const app = createWebApp({
    renderEvidence: { secret: RENDER_SECRET, siteBaseUrl: SITE_BASE },
  });
  const res401 = await app.request("/internal/render-evidence", {
    method: "POST",
    headers: { "content-type": "application/json", "x-evidence-renderer-secret": "wrong" },
    body: JSON.stringify({ dispute_id: DISPUTE_UUID, evidence_view_url: `${SITE_BASE}/internal/disputes/${DISPUTE_UUID}/evidence-view?exp=9999999999&sig=abc` }),
  });
  assert.equal(res401.status, 401);
});

test("renderer endpoint: SSRF allowlist rejects metadata, file://, foreign origin, and non-evidence paths", async () => {
  let fetchCalled = false;
  const app = createWebApp({
    renderEvidence: {
      secret: RENDER_SECRET,
      siteBaseUrl: SITE_BASE,
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response("unexpected", { status: 200 });
      }) as typeof fetch,
    },
  });

  const forbiddenUrls = [
    "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
    "file:///etc/passwd",
    "http://127.0.0.1:8080/internal/disputes/1/evidence-view?exp=1&sig=a",
    "https://evil.example.net/internal/disputes/1/evidence-view?exp=1&sig=a",
    `${SITE_BASE}/admin/users?exp=1&sig=a`,
    `${SITE_BASE}/internal/disputes/${DISPUTE_UUID}/evidence-view`, // missing exp/sig
    `https://user:pass@site.example.com/internal/disputes/${DISPUTE_UUID}/evidence-view?exp=1&sig=a`,
  ];

  for (const url of forbiddenUrls) {
    const res = await app.request("/internal/render-evidence", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-evidence-renderer-secret": RENDER_SECRET,
      },
      body: JSON.stringify({
        dispute_id: DISPUTE_UUID,
        evidence_view_url: url,
        unblur_frames: false,
      }),
    });
    assert.equal(res.status, 400, `expected 400 for ${url}`);
    const data = (await res.json()) as { error?: string };
    assert.equal(data.error, "forbidden_url");
  }
  assert.equal(fetchCalled, false);
});

test("renderer endpoint: fetches signed SITE_BASE_URL with redirect=error and returns valid blurred PDF + PNG", async () => {
  let seenInit: RequestInit | undefined;
  const app = createWebApp({
    renderEvidence: {
      secret: RENDER_SECRET,
      siteBaseUrl: SITE_BASE,
      defaultUnblurFrames: false,
      fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
        seenInit = init;
        return new Response(
          "<html><body><h1>PayPal Dispute PP-R-123</h1><p>Order ord_123 verified</p><div data-blurred='true'></div></body></html>",
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }) as typeof fetch,
    },
  });

  const res = await app.request("/internal/render-evidence", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-evidence-renderer-secret": RENDER_SECRET,
    },
    body: JSON.stringify({
      dispute_id: DISPUTE_UUID,
      evidence_view_url: `${SITE_BASE}/internal/disputes/${DISPUTE_UUID}/evidence-view?exp=9999999999&sig=validhex`,
      unblur_frames: false,
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(seenInit?.redirect, "error");

  const payload = (await res.json()) as {
    ok: boolean;
    artifacts: Array<{
      kind: string;
      filename: string;
      content_type: string;
      data_base64: string;
      sha256: string;
      blurred: boolean;
    }>;
  };
  assert.equal(payload.ok, true);
  assert.equal(payload.artifacts.length, 2);

  const pdf = payload.artifacts.find((a) => a.kind === "evidence_pdf");
  const png = payload.artifacts.find((a) => a.kind === "evidence_preview_png");
  assert.ok(pdf && png);
  assert.equal(pdf!.blurred, true);
  assert.equal(png!.blurred, true);

  const pdfBytes = Buffer.from(pdf!.data_base64, "base64");
  assert.ok(pdfBytes.subarray(0, 8).toString("latin1").startsWith("%PDF-1.4"));
  assert.equal(createHash("sha256").update(pdfBytes).digest("hex"), pdf!.sha256);

  const pngBytes = Buffer.from(png!.data_base64, "base64");
  assert.deepEqual(
    Array.from(pngBytes.subarray(0, 8)),
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  );
  assert.equal(createHash("sha256").update(pngBytes).digest("hex"), png!.sha256);
});

test("renderer: upstream redirect/failure returns 502 without leaking secrets", async () => {
  const res = await renderDisputeEvidence(
    {
      secretHeader: RENDER_SECRET,
      body: {
        dispute_id: DISPUTE_UUID,
        evidence_view_url: `${SITE_BASE}/internal/disputes/${DISPUTE_UUID}/evidence-view?exp=9999999999&sig=sig`,
      },
    },
    {
      secret: RENDER_SECRET,
      siteBaseUrl: SITE_BASE,
      fetchImpl: (async () => {
        throw new Error(`redirect blocked EVIDENCE_RENDERER_SECRET=${RENDER_SECRET}`);
      }) as typeof fetch,
    }
  );
  assert.equal(res.status, 502);
  assert.equal(res.body.error, "evidence_fetch_failed");
  assert.equal(JSON.stringify(res.body).includes(RENDER_SECRET), false);
});

test("eventFormat: renders all 6 dispute steps plus deadline_warning, escalated, and stopped", () => {
  const cases: Array<{ ev: OutboundEvent; expectSubstrings: string[] }> = [
    {
      ev: {
        type: "payment.dispute",
        severity: "critical",
        data: {
          auto_contest: true,
          dispute_kind: "chargeback",
          amount_minor: 5000,
          currency: "USD",
          status: "open",
          reason: "MERCHANDISE_OR_SERVICE_NOT_RECEIVED",
          customer: "j***@example.com",
          processor: "paypal",
          dispute_ref: "PP-R-100",
          order_id: "ord_12345678",
          admin_evidence_path: `/admin/disputes/${DISPUTE_UUID}/evidence`,
        },
      },
      expectSubstrings: ["Шаг 1/6", "авто-оспаривание", "PP-R-100", "/admin/disputes/"],
    },
    {
      ev: {
        type: "dispute.collecting",
        severity: "info",
        data: { dispute_ref: "PP-R-100", order_id: "ord_12345678", admin_evidence_path: `/admin/disputes/${DISPUTE_UUID}/evidence` },
      },
      expectSubstrings: ["Шаг 2/6", "Сбор доказательств"],
    },
    {
      ev: {
        type: "dispute.assembled",
        severity: "info",
        data: {
          dispute_ref: "PP-R-100",
          artifacts: ["evidence-pack.pdf", "evidence-preview.png"],
          blurred: true,
          admin_evidence_path: `/admin/disputes/${DISPUTE_UUID}/evidence`,
        },
      },
      expectSubstrings: ["Шаг 3/6", "evidence-pack.pdf", "Превью размыто: да"],
    },
    {
      ev: {
        type: "dispute.submitted",
        severity: "info",
        data: {
          dispute_ref: "PP-R-100",
          amount_minor: 5000,
          currency: "USD",
          submission_idempotency_key: "sub-key-abcdef12",
          provider_status: "UNDER_REVIEW",
        },
      },
      expectSubstrings: ["Шаг 4/6", "PayPal", "UNDER_REVIEW"],
    },
    {
      ev: {
        type: "dispute.provider_updated",
        severity: "info",
        data: { dispute_ref: "PP-R-100", status: "under_review", contest_state: "under_review" },
      },
      expectSubstrings: ["Шаг 5/6", "under_review"],
    },
    {
      ev: {
        type: "dispute.resolved",
        severity: "info",
        data: { dispute_ref: "PP-R-100", status: "resolved_won", amount_minor: 5000, currency: "USD" },
      },
      expectSubstrings: ["Шаг 6/6", "resolved_won"],
    },
    {
      ev: {
        type: "dispute.deadline_warning",
        severity: "warn",
        data: { window: "24h", dispute_ref: "PP-R-100", contest_state: "collecting", response_due_at: "2026-12-04T10:00:00Z" },
      },
      expectSubstrings: ["Дедлайн", "24h", "PP-R-100"],
    },
    {
      ev: {
        type: "dispute.escalated",
        severity: "critical",
        data: { dispute_ref: "PP-R-100", reason: "autosubmit_disabled", amount_minor: 5000, currency: "USD" },
      },
      expectSubstrings: ["ручной проверки", "autosubmit_disabled"],
    },
    {
      ev: {
        type: "dispute.stopped",
        severity: "warn",
        data: { dispute_ref: "PP-R-100" },
      },
      expectSubstrings: ["остановлено владельцем", "PP-R-100"],
    },
  ];

  for (const c of cases) {
    const text = formatOwnerEvent(c.ev);
    for (const sub of c.expectSubstrings) {
      assert.ok(text.includes(sub), `expected "${sub}" in "${text}"`);
    }
  }
});

test("dispute.stop_auto callback: executes stop and handles 409 already_submitted cleanly", async () => {
  await assert.rejects(
    () =>
      stepOwnerAction(String(OWNER_ID), "oa:tok", undefined, {
        secret: "owner-api-secret",
        baseUrl: SITE_BASE,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ ok: false, error: "already_submitted" }), {
            status: 409,
            headers: { "content-type": "application/json" },
          })) as typeof fetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof OwnerApiError);
      assert.equal(err.kind, "already_submitted");
      assert.ok(ownerApiErrorText(err).includes("уже отправлены в PayPal"));
      return true;
    }
  );

  const alerts: string[] = [];
  const edits: string[] = [];
  const deps: OwnerWriteDeps = {
    assistantEnabled: true,
    intake: async () => ({
      bookings: { paused: false, updated_at: "" },
      customs: { paused: false, updated_at: "" },
    }),
    issue: async () => ({ token: "oa:test" }),
    step: async () => ({
      ok: true,
      executed: true,
      action: "dispute.stop_auto",
      object_type: "payment_dispute",
      object_id: DISPUTE_UUID,
      status: "stopped_by_owner",
      version: 1,
    }),
    execute: async () => {
      throw new Error("unexpected execute");
    },
  };

  const ctx = {
    from: { id: OWNER_ID, is_bot: false },
    chat: { id: OWNER_ID, type: "private" },
    callbackQuery: { id: "cb1", data: "oa:validtoken" },
    answerCallbackQuery: async (opts?: { text?: string }) => {
      if (opts?.text) alerts.push(opts.text);
    },
    editMessageText: async (text: string) => {
      edits.push(text);
    },
    reply: async (text: string) => {
      edits.push(text);
    },
  } as any;

  await handleOwnerCallbackQuery(ctx, [String(OWNER_ID)], deps);
  assert.ok(edits.some((t) => t.includes("Авто-оспаривание диспута остановлено")));
  assert.equal(alerts[0], "Выполнено");
});

test("telegram /dispute <id>: enforces owner privacy, formats status, and attaches Stop button", async () => {
  const apiCalls: Array<{ method: string; payload: Record<string, any> }> = [];
  let requestedId = "";
  const disputeSample: OwnerDisputeStatus = {
    id: DISPUTE_UUID,
    processor: "paypal",
    external_dispute_id: "PP-R-DISPUTE-99",
    kind: "chargeback",
    status: "open",
    contest_state: "assembled",
    reason: "UNAUTHORIZED",
    amount_minor: 4500,
    currency: "USD",
    order_id: "ord_abc",
    customer: "b***@example.com",
    auto_contest_stopped: false,
    opened_at: "2026-12-03T01:00:00Z",
    retry_count: 0,
    admin_evidence_path: `/admin/disputes/${DISPUTE_UUID}/evidence`,
    artifacts: [
      {
        id: "art-1",
        kind: "evidence_pdf",
        filename: "evidence-pack.pdf",
        content_type: "application/pdf",
        size_bytes: 1200,
        sha256: "abc",
        blurred: true,
        created_at: "2026-12-03T01:01:00Z",
      },
    ],
    recent_audit: [{ id: "a1", step: "assembled", actor: "worker", created_at: "2026-12-03T01:01:00Z" }],
    stop_button: {
      label: "🛑 Стоп авто-оспаривание",
      token: "oa:stop-token-123",
      action: "dispute.stop_auto",
    },
    can_stop: true,
  };

  const reads: OwnerReads = {
    orders: async () => [],
    stuck: async () => ({
      thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
      counts: { bookings: 0, customs: 0, physical: 0 },
      items: [],
    }),
    digest: async (_id, period) => ({
      period,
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
      open_disputes: 1,
      owner_push_enabled: true,
      owner_push_configured: true,
    }),
    siteReady: async () => true,
    dispute: async (_ownerId, id) => {
      requestedId = id;
      return disputeSample;
    },
  };
  const ownerMode: OwnerModeStore = { isClient: async () => false, setClient: async () => undefined };
  const bot = createClientBot({
    token: "123456:TEST",
    ownerUserId: String(OWNER_ID),
    ownerUserIds: [String(OWNER_ID)],
    ownerMode,
    ownerReads: reads,
    clientTurn: async () => undefined,
    clientStart: async () => undefined,
  });
  bot.botInfo = {
    id: 123456,
    is_bot: true,
    first_name: "Bot",
    username: "test_bot",
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
    can_connect_to_business: false,
    has_main_web_app: false,
    has_topics_enabled: false,
    allows_users_to_create_topics: false,
  } as any;
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: true } as any;
  });

  const cmd = (fromId: number, text: string, chatType: "private" | "group" = "private", updateId = 1) =>
    bot.handleUpdate({
      update_id: updateId,
      message: {
        message_id: updateId,
        date: 0,
        chat: { id: chatType === "private" ? fromId : -1009, type: chatType },
        from: { id: fromId, is_bot: false, first_name: "U" },
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
      },
    } as Update);

  // Non-owner and group chat are ignored without touching reads.dispute
  await cmd(OTHER_ID, "/dispute PP-R-DISPUTE-99", "private", 1);
  await cmd(OWNER_ID, "/dispute PP-R-DISPUTE-99", "group", 2);
  assert.equal(requestedId, "");
  assert.equal(apiCalls.length, 0);

  // Empty arg returns usage hint
  await cmd(OWNER_ID, "/dispute", "private", 3);
  assert.ok(String(apiCalls[0]?.payload?.text).includes("Использование: /dispute"));

  // Valid owner query returns dispute status + Stop inline button
  await cmd(OWNER_ID, "/dispute PP-R-DISPUTE-99", "private", 4);
  assert.equal(requestedId, "PP-R-DISPUTE-99");
  const msg = apiCalls[1];
  assert.ok(String(msg?.payload?.text).includes("PP-R-DISPUTE-99"));
  assert.ok(String(msg?.payload?.text).includes("evidence-pack.pdf"));
  const inlineBtns = (msg?.payload?.reply_markup?.inline_keyboard ?? []).flat();
  assert.ok(inlineBtns.length >= 1);
  assert.equal(inlineBtns[0].callback_data, "oa:stop-token-123");
  assert.equal(inlineBtns[0].style, "danger");
  assert.ok(inlineBtns.some((b: any) => b.copy_text?.text === "PP-R-DISPUTE-99"));
});
