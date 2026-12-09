import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEscalationCreatePayload,
  sanitizeSiteDataForModel,
} from "./siteApi.js";

test("escalation create payload forwards IP + telegram id in body and headers", () => {
  const { headers, body } = buildEscalationCreatePayload({
    question: "Can we do X?",
    topic: "prompt_injection",
    session_id: "sess-1",
    client_ip: "154.83.11.38",
    telegram_user_id: "123456789",
    user_agent: "TestAgent/1.0",
    channel: "telegram",
  });
  assert.equal(headers["X-Client-IP"], "154.83.11.38");
  assert.equal(headers["X-Forwarded-For"], "154.83.11.38");
  assert.equal(headers["X-Telegram-User-Id"], "123456789");
  assert.equal(headers["X-Client-Channel"], "telegram");
  assert.equal(body.client_ip, "154.83.11.38");
  assert.equal(body.telegram_user_id, "123456789");
  assert.equal(body.channel, "telegram");
  assert.equal(body.session_id, "sess-1");
});

test("escalation create payload omits empty attribution", () => {
  const { headers, body } = buildEscalationCreatePayload({
    question: "q",
    session_id: "s",
  });
  assert.equal(headers["X-Client-IP"], undefined);
  assert.equal(body.client_ip, undefined);
  assert.equal(body.telegram_user_id, undefined);
});

test("sanitizeSiteDataForModel strips emails logins phones admin fields", () => {
  const cleaned = sanitizeSiteDataForModel({
    status: "paid",
    order_id: "ord-1",
    buyer_email: "buyer@example.com",
    creator_email: "creator@example.com",
    login: "secretlogin",
    phone: "+15551234567",
    admin_path: "/admin/orders/1",
    nested: { email: "x@y.com", ok: true },
    note: "plain@example.com",
  }) as Record<string, unknown>;
  assert.equal(cleaned.status, "paid");
  assert.equal(cleaned.order_id, "ord-1");
  assert.equal(cleaned.buyer_email, undefined);
  assert.equal(cleaned.creator_email, undefined);
  assert.equal(cleaned.login, undefined);
  assert.equal(cleaned.phone, undefined);
  assert.equal(cleaned.admin_path, undefined);
  assert.deepEqual(cleaned.nested, { ok: true });
  assert.equal(cleaned.note, "[redacted]");
});
