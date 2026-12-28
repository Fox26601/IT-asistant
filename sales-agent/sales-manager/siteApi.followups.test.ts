import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeEscalationFollowupRow,
  normalizeEscalationStatusRow,
} from "./siteApi.js";

test("sales-agent GET keeps session keys and suppress_client_reply, drops buyer_email", () => {
  const row = normalizeEscalationStatusRow({
    escalation_id: "e1",
    status: "answered",
    answer: "ok",
    session_id: "s1",
    telegram_user_id: "99",
    question: "Can we?",
    suppress_client_reply: true,
    buyer_email: "buyer@example.com",
  });
  assert.equal(row.session_id, "s1");
  assert.equal(row.telegram_user_id, "99");
  assert.equal(row.question, "Can we?");
  assert.equal(row.suppress_client_reply, true);
  assert.equal("buyer_email" in row, false);
});

test("followup DTO keeps answer only when status is answered", () => {
  const answered = normalizeEscalationFollowupRow({
    id: "e2",
    status: "answered",
    answer: "yes",
    session_id: "s2",
    telegram_user_id: "",
    question: "q",
  });
  assert.equal(answered.escalation_id, "e2");
  assert.equal(answered.answer, "yes");
  const open = normalizeEscalationFollowupRow({
    escalation_id: "e3",
    status: "open",
    answer: "should-hide",
    session_id: "",
    telegram_user_id: "1",
    question: "q",
  });
  assert.equal(open.answer, null);
});
