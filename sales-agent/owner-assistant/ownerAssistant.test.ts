import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { parseOwnerUserIds } from "../config/env.js";
import {
  signOwnerEvent,
  verifyOwnerEventSignature,
  verifyRenderWebhook,
} from "../shared/security/ownerSignature.js";
import { redactSecrets } from "../shared/security/redact.js";
import { formatOwnerEvent, parseOwnerEvent } from "./eventFormat.js";
import { handleOwnerEvent, type EventStore } from "./ownerEventHandler.js";
import { formatDigest, formatStuck, formatHealth } from "./digestFormat.js";
import { OwnerApiError, ownerApiGet } from "./ownerApi.js";
import { isOwnerPrivateContext, isOwnerTelegramId } from "./ownerAuth.js";
import { handleRenderDeploy } from "./renderDeploy.js";
import { planDigests, runDigestCron, runStuckCron } from "./scheduler.js";
import { safeText } from "./textSafety.js";
import type { ReminderStore } from "./stores.js";

const SECRET = "test-owner-notify-secret-0123456789";
const NOW = Date.UTC(2026, 11, 3, 7, 0, 0);
const nowSec = Math.floor(NOW / 1000);

function memoryStore(): EventStore & { ids: Set<string> } {
  const ids = new Set<string>();
  return {
    ids,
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

const paidEvent = {
  event_id: "paid:p1:abc",
  type: "payment.paid",
  severity: "info",
  occurred_at: "2026-12-03T06:59:00Z",
  data: {
    processor: "paypal",
    kind: "booking",
    amount_minor: 5000,
    currency: "USD",
    customer: "j***@example.com",
    payment_ref: "abcd1234",
    order_kind: "booking",
    order_id: "bk-0000111122223333",
  },
};

function signed(body: string, ts = nowSec, secret = SECRET) {
  return {
    rawBody: body,
    timestampHeader: String(ts),
    signatureHeader: signOwnerEvent(secret, ts, body),
  };
}

test("valid signature is accepted, previous secret works during rotation", () => {
  const body = "{}";
  const ok = verifyOwnerEventSignature({
    secrets: [SECRET],
    timestampHeader: String(nowSec),
    signatureHeader: signOwnerEvent(SECRET, nowSec, body),
    body,
    nowMs: NOW,
  });
  assert.equal(ok.ok, true);
  const prev = verifyOwnerEventSignature({
    secrets: ["new-secret-value-0123456789", SECRET],
    timestampHeader: String(nowSec),
    signatureHeader: signOwnerEvent(SECRET, nowSec, body),
    body,
    nowMs: NOW,
  });
  assert.equal(prev.ok, true);
});

test("wrong HMAC is rejected and sends nothing", async () => {
  const sent: string[] = [];
  const body = JSON.stringify(paidEvent);
  const res = await handleOwnerEvent(
    {
      rawBody: body,
      timestampHeader: String(nowSec),
      signatureHeader: signOwnerEvent("some-other-secret-0123456789", nowSec, body),
    },
    {
      secrets: [SECRET],
      store: memoryStore(),
      send: async (t) => (sent.push(t), "sent"),
      nowMs: NOW,
    }
  );
  assert.equal(res.status, 401);
  assert.deepEqual(sent, []);
});

test("tampered body fails the signature", async () => {
  const body = JSON.stringify(paidEvent);
  const input = signed(body);
  const res = await handleOwnerEvent(
    { ...input, rawBody: body.replace("5000", "9000") },
    { secrets: [SECRET], store: memoryStore(), send: async () => "sent", nowMs: NOW }
  );
  assert.equal(res.status, 401);
});

test("stale and future timestamps are rejected", async () => {
  const body = JSON.stringify(paidEvent);
  for (const ts of [nowSec - 301, nowSec + 301]) {
    const res = await handleOwnerEvent(signed(body, ts), {
      secrets: [SECRET],
      store: memoryStore(),
      send: async () => "sent",
      nowMs: NOW,
    });
    assert.equal(res.status, 401, `ts offset ${ts - nowSec}`);
  }
});

test("missing headers and unconfigured secret fail closed", async () => {
  const body = JSON.stringify(paidEvent);
  const deps = { store: memoryStore(), send: async () => "sent" as const, nowMs: NOW };
  const missing = await handleOwnerEvent(
    { rawBody: body, timestampHeader: undefined, signatureHeader: undefined },
    { ...deps, secrets: [SECRET] }
  );
  assert.equal(missing.status, 401);
  const unconfigured = await handleOwnerEvent(signed(body), { ...deps, secrets: ["", ""] });
  assert.equal(unconfigured.status, 503);
});

test("answered and dismissed escalation events run buyer follow-up after owner notify", async () => {
  const delivered: string[] = [];
  const answered = {
    event_id: "esc-ans-1",
    type: "ai.escalation.answered",
    severity: "info",
    occurred_at: "2026-12-03T06:59:00Z",
    data: { escalation_id: "11111111-1111-1111-1111-111111111111" },
  };
  const deps = {
    secrets: [SECRET],
    store: memoryStore(),
    send: async () => "sent" as const,
    nowMs: NOW,
    deliverBuyerFollowUp: async (event: { type: string; data: Record<string, unknown> }) => {
      delivered.push(`${event.type}:${String(event.data.escalation_id || "")}`);
    },
  };
  const first = await handleOwnerEvent(signed(JSON.stringify(answered)), deps);
  const second = await handleOwnerEvent(signed(JSON.stringify(answered)), deps);
  assert.equal(first.status, 200);
  assert.equal(second.body.deduped, true);
  assert.deepEqual(delivered, [
    "ai.escalation.answered:11111111-1111-1111-1111-111111111111",
  ]);

  const dismissed = {
    ...answered,
    event_id: "esc-dis-1",
    type: "ai.escalation.dismissed",
  };
  assert.equal(
    (await handleOwnerEvent(signed(JSON.stringify(dismissed)), deps)).status,
    200
  );
  assert.equal(delivered.length, 2);
});

test("duplicate event_id is delivered once", async () => {
  const sent: string[] = [];
  const store = memoryStore();
  const body = JSON.stringify(paidEvent);
  const deps = {
    secrets: [SECRET],
    store,
    send: async (t: string) => (sent.push(t), "sent" as const),
    nowMs: NOW,
  };
  const first = await handleOwnerEvent(signed(body), deps);
  const second = await handleOwnerEvent(signed(body), deps);
  assert.equal(first.status, 200);
  assert.equal(first.body.deduped, false);
  assert.equal(second.status, 200);
  assert.equal(second.body.deduped, true);
  assert.equal(sent.length, 1);
});

test("failed telegram send releases the claim so the retry delivers", async () => {
  const store = memoryStore();
  const body = JSON.stringify(paidEvent);
  let ok = false;
  const deps = {
    secrets: [SECRET],
    store,
    send: async () => (ok ? ("sent" as const) : ("failed" as const)),
    nowMs: NOW,
  };
  assert.equal((await handleOwnerEvent(signed(body), deps)).status, 502);
  assert.equal(store.ids.size, 0);
  ok = true;
  assert.equal((await handleOwnerEvent(signed(body), deps)).status, 200);
});

test("malformed, oversized and bad-severity events are rejected", async () => {
  const deps = { secrets: [SECRET], store: memoryStore(), send: async () => "sent" as const, nowMs: NOW };
  assert.equal((await handleOwnerEvent(signed("not json"), deps)).status, 400);
  assert.equal(
    (await handleOwnerEvent(signed(JSON.stringify({ ...paidEvent, severity: "P9" })), deps)).status,
    400
  );
  assert.equal(
    (await handleOwnerEvent(signed(JSON.stringify({ ...paidEvent, event_id: "" })), deps)).status,
    400
  );
  const big = JSON.stringify({ ...paidEvent, data: { blob: "x".repeat(70_000) } });
  assert.equal((await handleOwnerEvent(signed(big), deps)).status, 413);
});

test("event cards are masked and never echo raw PII or unknown fields", () => {
  const ev = parseOwnerEvent({
    ...paidEvent,
    data: {
      ...paidEvent.data,
      customer: "jane.doe@example.com",
      reason: "call +1 (555) 123-4567 now",
      secret_token: "should-not-appear",
    },
  });
  assert.ok(ev);
  const text = formatOwnerEvent(ev!);
  assert.match(text, /50\.00 USD/);
  assert.ok(!text.includes("jane.doe@example.com"));
  assert.ok(!text.includes("should-not-appear"));
  const dispute = formatOwnerEvent(
    parseOwnerEvent({
      event_id: "d1",
      type: "payment.dispute",
      severity: "P0",
      occurred_at: "",
      data: { dispute_kind: "chargeback", reason: "call +1 (555) 123-4567", amount_minor: 1234, currency: "USD", response_due_at: "2026-12-10T00:00:00Z" },
    })!
  );
  assert.match(dispute, /P0/);
  assert.ok(!dispute.includes("555"));
  assert.match(dispute, /2026-12-10T00:00:00Z/);
  assert.equal(safeText("a@b.com").includes("a@b.com"), false);
});

test("unknown event type renders a bare marker", () => {
  const text = formatOwnerEvent(
    parseOwnerEvent({ event_id: "x", type: "weird.thing", severity: "info", occurred_at: "", data: { token: "t0k3n" } })!
  );
  assert.ok(!text.includes("t0k3n"));
});

test("numeric allowlist: usernames, bots, groups and unlisted ids are refused", () => {
  const list = ["390914758"];
  assert.equal(isOwnerTelegramId(390914758, list), true);
  assert.equal(isOwnerTelegramId("@owner", list), false);
  assert.equal(isOwnerTelegramId(111, list), false);
  assert.equal(isOwnerTelegramId(undefined, list), false);
  assert.equal(isOwnerTelegramId(390914758, []), false);
  const base = { from: { id: 390914758, is_bot: false }, chat: { id: 390914758, type: "private" } };
  assert.equal(isOwnerPrivateContext(base, list), true);
  assert.equal(isOwnerPrivateContext({ ...base, chat: { id: -100, type: "group" } }, list), false);
  assert.equal(isOwnerPrivateContext({ ...base, from: { id: 390914758, is_bot: true } }, list), false);
  assert.equal(isOwnerPrivateContext({ ...base, chat: { id: 5, type: "private" } }, list), false);
});

test("parseOwnerUserIds keeps numeric ids only and merges the legacy id", () => {
  assert.deepEqual(parseOwnerUserIds("1, 2;abc,@x,0,2", "3"), ["1", "2", "3"]);
  assert.deepEqual(parseOwnerUserIds("", ""), []);
});

test("owner API client sends both headers, refuses redirects and maps errors", async () => {
  let seen: { url: string; headers: Record<string, string>; redirect?: string } | null = null;
  const okFetch = (async (url: URL, init: RequestInit) => {
    seen = { url: String(url), headers: init.headers as Record<string, string>, redirect: init.redirect };
    return new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 });
  }) as unknown as typeof fetch;
  await ownerApiGet("/api/owner/orders", "42", { kind: "booking", limit: 5 }, {
    fetchImpl: okFetch,
    baseUrl: "https://site.example",
    secret: "s3cret-value",
  });
  assert.equal(seen!.url, "https://site.example/api/owner/orders?kind=booking&limit=5");
  assert.equal(seen!.headers["X-Owner-Api-Secret"], "s3cret-value");
  assert.equal(seen!.headers["X-Owner-Telegram-Id"], "42");
  assert.equal(seen!.redirect, "error");

  await assert.rejects(
    ownerApiGet("/x", "42", {}, { baseUrl: "https://site.example", secret: "" }),
    (e: unknown) => e instanceof OwnerApiError && e.kind === "not_configured"
  );
  for (const [status, kind] of [[401, "auth"], [403, "auth"], [503, "disabled"], [429, "rate_limited"], [500, "upstream"]] as const) {
    const f = (async () => new Response("{}", { status })) as unknown as typeof fetch;
    await assert.rejects(
      ownerApiGet("/x", "42", {}, { fetchImpl: f, baseUrl: "https://site.example", secret: "s" }),
      (e: unknown) => e instanceof OwnerApiError && e.kind === kind
    );
  }
});

test("redaction covers the new owner secrets", () => {
  const text = redactSecrets(
    "OWNER_API_SECRET=abc123 OWNER_NOTIFY_WEBHOOK_SECRET: def456 RENDER_DEPLOY_WEBHOOK_SECRET=ghi789 whsec_AbCdEfGh12345678"
  );
  for (const leak of ["abc123", "def456", "ghi789", "AbCdEfGh12345678"]) {
    assert.ok(!text.includes(leak), leak);
  }
});

const RENDER_KEY = Buffer.from("render-signing-key-material-0123456789");
const RENDER_SECRET = `whsec_${RENDER_KEY.toString("base64")}`;

function renderSigned(body: string, id = "msg_1", ts = nowSec, key: Buffer = RENDER_KEY) {
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return { rawBody: body, webhookId: id, timestampHeader: String(ts), signatureHeader: `v1,${sig}` };
}

const deployEnded = JSON.stringify({
  type: "deploy_ended",
  timestamp: "2026-12-03T07:00:00Z",
  data: { id: "dep-abcdef1234567890", serviceId: "srv-abcdef1234567890", status: "failed" },
});

test("Render webhook: wrong secret, stale timestamp and missing headers are rejected", async () => {
  const sent: string[] = [];
  const deps = { secret: RENDER_SECRET, store: memoryStore(), send: async (t: string) => (sent.push(t), "sent" as const), nowMs: NOW };
  const wrong = await handleRenderDeploy(renderSigned(deployEnded, "m1", nowSec, Buffer.from("other-key-0123456789")), deps);
  assert.equal(wrong.status, 401);
  const stale = await handleRenderDeploy(renderSigned(deployEnded, "m2", nowSec - 1000), deps);
  assert.equal(stale.status, 401);
  const missing = await handleRenderDeploy(
    { rawBody: deployEnded, webhookId: undefined, timestampHeader: undefined, signatureHeader: undefined },
    deps
  );
  assert.equal(missing.status, 401);
  const unset = await handleRenderDeploy(renderSigned(deployEnded), { ...deps, secret: "" });
  assert.equal(unset.status, 503);
  assert.deepEqual(sent, []);
});

test("Render webhook: valid deploy failure alerts once, replay is deduped, other events ignored", async () => {
  const sent: string[] = [];
  const deps = { secret: RENDER_SECRET, store: memoryStore(), send: async (t: string) => (sent.push(t), "sent" as const), nowMs: NOW };
  const first = await handleRenderDeploy(renderSigned(deployEnded, "m3"), deps);
  const replay = await handleRenderDeploy(renderSigned(deployEnded, "m3"), deps);
  assert.equal(first.status, 200);
  assert.equal(replay.body.deduped, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /P0/);
  const other = await handleRenderDeploy(renderSigned(JSON.stringify({ type: "service_suspended", data: {} }), "m4"), deps);
  assert.equal(other.body.ignored, true);
  assert.equal(verifyRenderWebhook({ secret: RENDER_SECRET, id: "m3", timestampHeader: String(nowSec), signatureHeader: "v2,xx", body: "{}", nowMs: NOW }).ok, false);
});

test("digest window: sends once per local date, weekly only on Monday", () => {
  const tz = "Asia/Jerusalem";
  const mondayMorning = new Date(Date.UTC(2026, 11, 7, 7, 0, 0));
  const plan = planDigests({ now: mondayMorning, timeZone: tz, targetHour: 9, lastDailyDate: "", lastWeeklyDate: "" });
  assert.deepEqual(plan, { date: "2026-12-07", daily: true, weekly: true });
  const tuesday = planDigests({ now: new Date(Date.UTC(2026, 11, 8, 7, 0, 0)), timeZone: tz, targetHour: 9, lastDailyDate: "", lastWeeklyDate: "" });
  assert.equal(tuesday.weekly, false);
  const early = planDigests({ now: new Date(Date.UTC(2026, 11, 7, 6, 0, 0)), timeZone: tz, targetHour: 9, lastDailyDate: "", lastWeeklyDate: "" });
  assert.equal(early.daily, false);
  const again = planDigests({ now: mondayMorning, timeZone: tz, targetHour: 9, lastDailyDate: "2026-12-07", lastWeeklyDate: "2026-12-07" });
  assert.equal(again.daily, false);
  assert.equal(again.weekly, false);
});

test("digest cron sends once and records the date; no owner means no call", async () => {
  const meta = new Map<string, string>();
  const calls: string[] = [];
  const digest = { period: "daily", paid: { count: 2, revenue: [{ currency: "USD", amount_minor: 7000, count: 2 }] }, by_kind: [{ kind: "booking", count: 2 }], new_subscriptions: 0, disputes_opened: 0, open_disputes: 0, failed_payments: 0, dead_letter_jobs: 0, stuck: { bookings: 0, customs: 0, physical: 0 } };
  const deps = {
    now: new Date(Date.UTC(2026, 11, 3, 7, 0, 0)),
    timeZone: "Asia/Jerusalem",
    targetHour: 9,
    ownerTelegramId: "42",
    getMeta: async (k: string) => meta.get(k) ?? "",
    setMeta: async (k: string, v: string) => void meta.set(k, v),
    fetchDigest: async () => digest,
    send: async (t: string) => (calls.push(t), "sent" as const),
  };
  assert.equal((await runDigestCron(deps)).daily, true);
  assert.equal((await runDigestCron(deps)).daily, false);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /70\.00 USD/);
  const none = await runDigestCron({ ...deps, ownerTelegramId: "" });
  assert.equal(none.skipped, "no_owner");
});

test("stuck reminders are throttled per item", async () => {
  const sentAt = new Map<string, number>();
  const reminders: ReminderStore = {
    async dueKeys(keys, gap, now) {
      return keys.filter((k) => !sentAt.has(k) || now - sentAt.get(k)! >= gap);
    },
    async markSent(keys, now) {
      for (const k of keys) sentAt.set(k, now);
    },
  };
  const report = { thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 }, counts: { bookings: 1, customs: 1, physical: 0 }, items: [
    { kind: "booking", id: "b1", ref: "b1", label: "", age_hours: 3, amount_minor: 5000, currency: "USD", customer: "j***@x.com" },
    { kind: "customs", id: "c1", ref: "c1", label: "", age_hours: 50, amount_minor: 9000, currency: "USD", customer: "k***@x.com" },
  ] };
  const messages: string[] = [];
  const base = { remindGapMs: 6 * 3_600_000, ownerTelegramId: "42", fetchStuck: async () => report, reminders, send: async (t: string) => (messages.push(t), "sent" as const) };
  assert.equal((await runStuckCron({ ...base, nowMs: 0 })).reminded, 2);
  assert.equal((await runStuckCron({ ...base, nowMs: 3_600_000 })).reminded, 0);
  assert.equal((await runStuckCron({ ...base, nowMs: 7 * 3_600_000 })).reminded, 2);
  assert.equal(messages.length, 2);
  const failing = await runStuckCron({ ...base, nowMs: 20 * 3_600_000, send: async () => "failed" });
  assert.equal(failing.skipped, "send_failed");
  assert.equal(sentAt.get("booking:b1"), 7 * 3_600_000);
});

test("report formatters stay compact and masked", () => {
  assert.match(formatStuck({ thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 }, counts: { bookings: 0, customs: 0, physical: 0 }, items: [] }), /нет/);
  const health = formatHealth({ database_ok: true, dispute_table_ready: true, jobs_pending: 1, jobs_failed_24h: 0, oldest_pending_job_seconds: 30, webhooks_stuck: 0, failed_payments_15m: 0, open_disputes: 0, last_paid_at: "2026-12-03T06:00:00Z", owner_push_enabled: true, owner_push_configured: true }, true);
  assert.match(health, /2026-12-03T06:00:00Z/);
  assert.match(formatDigest({ period: "weekly", paid: { count: 1, revenue: [] }, previous: { count: 3, revenue: [] }, by_kind: [], new_subscriptions: 0, disputes_opened: 0, open_disputes: 0, failed_payments: 0, dead_letter_jobs: 2, stuck: { bookings: 0, customs: 0, physical: 0 } }), /Итоги недели[\s\S]*Прошлая неделя/);
});
