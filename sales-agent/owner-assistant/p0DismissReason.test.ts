import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { Hono } from "hono";
import { fetchAiEscalationDetail, runAiAction, type AiOwnerApiDeps } from "./aiOwnerApi.js";
import { formatDismissReasonsKeyboard } from "./escalationCards.js";
import {
  DISMISS_REASONS,
  p0DismissReasonOptions,
  requiresP0DismissReason,
} from "./escalationDismissReasons.js";
import { renderOwnerMiniAppHtml } from "./miniAppHtml.js";
import { mountMiniAppRoutes } from "./miniAppRoutes.js";

const BOT_TOKEN = "123456:TEST_BOT_TOKEN_FOR_P0_REASONS";
const OWNER_ID = 100200300;
const NOW_SEC = 1_796_300_000;
const ESC_ID = "11111111-2222-4333-8444-555555a1b2c3";
const HF_REASONS = ["already_in_rules", "irrelevant", "spam", "needs_human", "other"];

function signInitData(): string {
  const fields: Record<string, string> = {
    auth_date: String(NOW_SEC - 10),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Owner" }),
  };
  const pairs = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const check = pairs.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(BOT_TOKEN, "utf8").digest();
  const sp = new URLSearchParams(fields);
  sp.set("hash", createHmac("sha256", secretKey).update(check, "utf8").digest("hex"));
  return sp.toString();
}

type Row = Record<string, unknown>;

/** Minimal HornyFans owner contract for detail, issue, confirm and execute. */
function fakeSite(opts: { p0: boolean; detail?: Row; failWith?: string }) {
  const calls: string[] = [];
  const issued: Array<{ action: string; payload: Row }> = [];
  const row: Row = {
    escalation_id: ESC_ID,
    status: "open",
    question: "Is this available on Friday?",
    topic: "schedule",
    context_excerpt: "user: Is this available on Friday?",
    proposed_answer: "",
    answer_text: "",
    priority: 1,
    occurrences: 1,
    human_active: false,
    is_p0: opts.p0,
    require_2step: opts.p0,
    p0_dismiss_reasons: HF_REASONS,
    ...opts.detail,
  };
  let pending: { action: string; payload: Row; confirmed: boolean } | null = null;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = init?.body ? (JSON.parse(String(init.body)) as Row) : {};
    if (path === `/api/owner/ai/escalations/${ESC_ID}`) return json({ ok: true, escalation: row });
    calls.push(path.replace("/api/owner/actions/", ""));
    if (path.endsWith("/issue")) {
      const action = String(body.action_name);
      const payload = body.payload as Row;
      issued.push({ action, payload });
      const needsConfirm = action === "ai.escalation.dismiss" && (opts.p0 || row.require_2step === true);
      pending = { action, payload, confirmed: !needsConfirm };
      return json({ ok: true, token: "tok", expires_at: "", requires_confirm: needsConfirm });
    }
    if (path.endsWith("/confirm") && pending) {
      pending.confirmed = true;
      return json({ ok: true });
    }
    if (path.endsWith("/execute") && pending) {
      if (!pending.confirmed) return json({ ok: false, error: "not_confirmed" }, 400);
      const fail = (message: string) => json({ ok: false, error: "action_failed", message }, 400);
      if (opts.failWith) return fail(opts.failWith);
      if (pending.action === "ai.escalation.handoff_human") {
        row.human_active = true;
        return json({ ok: true });
      }
      const reason = String(pending.payload.reason);
      if (opts.p0 && !HF_REASONS.includes(reason)) return fail("p0_reason_required");
      row.status = "dismissed";
      row.resolved_reason = reason;
      return json({ ok: true });
    }
    return json({ ok: false, error: "not_found" }, 404);
  }) as typeof fetch;

  const api: AiOwnerApiDeps = { baseUrl: "https://site.example", secret: "owner-api-secret", fetchImpl };
  const app = new Hono();
  mountMiniAppRoutes(app, {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    nowSec: () => NOW_SEC,
    checkOwnerLimit: undefined,
    aiEscalationDetail: (owner, id) => fetchAiEscalationDetail(owner, id, api),
    aiRunAction: (owner, action, payload, o) => runAiAction(owner, action, payload, o, api),
  });
  const headers = { "Content-Type": "application/json", "X-Telegram-Init-Data": signInitData() };
  const base = `/webapp/api/ai/escalations/${ESC_ID}`;
  return {
    calls,
    issued,
    row,
    detail: async () => ((await (await app.request(base, { headers })).json()) as { escalation: Row }).escalation,
    act: async (body: Row) => {
      const res = await app.request(`${base}/action`, { method: "POST", headers, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as Row };
    },
  };
}

test("P0 reasons reuse the bot picker and match the HornyFans allowlist", async () => {
  const bound: unknown[] = [];
  const kb = await formatDismissReasonsKeyboard(
    async (p) => {
      bound.push(p.reason);
      return "oe:x";
    },
    ESC_ID,
    "open",
    "newest",
    0
  );
  const labels = kb.inline_keyboard.flat().map((b) => b.text);
  assert.deepEqual(labels, ["Уже в правилах", "Нерелевантно", "Спам", "Нужен человек", "Другое…", "⬅️ Назад"]);
  assert.deepEqual(bound.slice(0, 5), ["already_in_rules", "irrelevant", "spam", "need_human", "other"]);
  assert.deepEqual(DISMISS_REASONS.map((r) => r.p0Code), HF_REASONS);
  assert.deepEqual(
    p0DismissReasonOptions({}).map((r) => r.label),
    ["Уже в правилах", "Нерелевантно", "Спам", "Нужен человек", "Другое"]
  );
  assert.deepEqual(p0DismissReasonOptions({ p0_dismiss_reasons: ["spam", "new_code"] }), [
    { code: "spam", label: "Спам" },
    { code: "new_code", label: "new_code" },
  ]);
});

test("HornyFans is_p0 decides whether a reason is required", () => {
  assert.equal(requiresP0DismissReason({ is_p0: true, priority: 1 }), true);
  assert.equal(requiresP0DismissReason({ is_p0: false, priority: 0, dispute_id: "d1" }), false);
  assert.equal(requiresP0DismissReason({ priority: 0 }), true);
  assert.equal(requiresP0DismissReason({ priority: 1 }), false);
});

test("detail exposes reason options only for P0, whatever priority says", async () => {
  for (const priority of [0, 1, 2]) {
    const esc = await fakeSite({ p0: true, detail: { priority } }).detail();
    assert.deepEqual(
      (esc.dismiss_reason_options as Array<{ code: string }>).map((r) => r.code),
      HF_REASONS
    );
  }
  const plain = await fakeSite({ p0: false, detail: { require_2step: true, question: "сумма" } }).detail();
  assert.equal(plain.dismiss_reason_options, undefined);
});

for (const action of ["dismiss", "close"]) {
  test(`P0 ${action} without a valid reason asks for one and writes nothing`, async () => {
    const site = fakeSite({ p0: true });
    for (const extra of [{}, { reason: "dismissed" }, { p0_reason: "closed" }, { p0_reason: "free text" }]) {
      const res = await site.act({ action, ...extra });
      assert.equal(res.status, 200);
      assert.equal(res.body.executed, false);
      assert.equal(res.body.needs_reason, true);
      assert.equal((res.body.reasons as unknown[]).length, 5);
    }
    assert.deepEqual(site.calls, []);
    assert.equal(site.row.status, "open");
  });

  test(`P0 ${action} with a reason runs issue, confirm and execute`, async () => {
    for (const reason of ["already_in_rules", "irrelevant", "spam", "other"]) {
      const site = fakeSite({ p0: true });
      const res = await site.act({ action, p0_reason: reason });
      assert.equal(res.body.executed, true);
      assert.equal(res.body.status, "dismissed");
      assert.deepEqual(site.calls, ["issue", "confirm", "execute"]);
      assert.deepEqual(site.issued, [
        { action: "ai.escalation.dismiss", payload: { escalation_id: ESC_ID, reason } },
      ]);
    }
  });

  test(`P0 ${action} with needs_human hands off like the bot`, async () => {
    const site = fakeSite({ p0: true });
    const res = await site.act({ action, p0_reason: "needs_human" });
    assert.equal(res.body.executed, true);
    assert.deepEqual(site.issued, [
      { action: "ai.escalation.handoff_human", payload: { escalation_id: ESC_ID } },
    ]);
    assert.equal(site.row.status, "open");
    assert.equal(site.row.human_active, true);
  });

  test(`${action} falls back to the picker when execute reports p0_reason_required`, async () => {
    const site = fakeSite({ p0: true, detail: { is_p0: undefined, p0_dismiss_reasons: undefined } });
    const first = await site.act({ action });
    assert.equal(first.status, 200);
    assert.equal(first.body.needs_reason, true);
    const second = await site.act({ action, p0_reason: "other" });
    assert.equal(second.body.status, "dismissed");
    assert.equal(site.row.resolved_reason, "other");
  });
}

test("non-P0 dismiss and close keep their previous reasons", async () => {
  const cases: Array<[Row, string]> = [
    [{ action: "dismiss", reason: "dismissed" }, "dismissed"],
    [{ action: "dismiss", confirm: true }, "dismissed"],
    [{ action: "close" }, "closed"],
    [{ action: "close", reason: "spam" }, "closed"],
  ];
  for (const [body, reason] of cases) {
    const site = fakeSite({ p0: false });
    const res = await site.act(body);
    assert.equal(res.body.status, "dismissed");
    assert.deepEqual(site.calls, ["issue", "execute"]);
    assert.deepEqual(site.issued[0].payload, { escalation_id: ESC_ID, reason });
  }
});

test("other execute failures still surface as errors", async () => {
  const res = await fakeSite({ p0: false, failWith: "db_unavailable" }).act({ action: "close" });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, "bad_request");
});

test("Mini App HTML wires the picker into Dismiss, Close and the server fallback", () => {
  const html = renderOwnerMiniAppHtml();
  assert.ok(html.includes('if (p0Reasons) return runP0Dismiss(esc, "dismiss", p0Reasons);'));
  assert.ok(html.includes('if (p0Reasons) return runP0Dismiss(esc, "close", p0Reasons);'));
  assert.ok(html.includes("return runP0Dismiss(esc, action, res.reasons);"));
  assert.ok(html.includes('return runAiEscAction(esc, "dismiss", { reason: "dismissed" });'));
  assert.ok(html.includes('return runAiEscAction(esc, "close");'));
});
