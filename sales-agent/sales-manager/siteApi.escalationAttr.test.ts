import assert from "node:assert/strict";
import test from "node:test";
import { buildEscalationCreatePayload } from "./siteApi.js";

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
