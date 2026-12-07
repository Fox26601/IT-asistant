import assert from "node:assert/strict";
import { test } from "node:test";
import {
  escShortId,
  isMoneyOrLegalTopic,
  ruleShortId,
  snapshotFromRule,
  type AiEscalation,
  type AiRoutingRule,
} from "./aiOwnerApi.js";
import { memoryAiCbStore, bindCb, parseCbData, formatCbData } from "./aiOpaqueTokens.js";
import { defaultWizardSnapshot, memoryAiFlowStore, startFlow } from "./aiFlowState.js";
import {
  filterEscalations,
  formatEscalationBody,
  minutesUntilMorningJerusalem,
  sortEscalations,
} from "./escalationCards.js";
import { fillTemplate, listTemplates } from "./escalationTemplates.js";
import { filterRules, formatRuleCard, sortRules } from "./rulesCards.js";
import { OWNER_EVENT_TYPES, formatOwnerEvent, parseOwnerEvent } from "./eventFormat.js";
import { OWNER_COMMANDS } from "../messaging/botProfile.js";

const baseEsc = (over: Partial<AiEscalation> = {}): AiEscalation => ({
  id: "a1b2c3d4-1111-4222-8333-444455556666",
  status: "open",
  question: "Можно ли кастом за $40?",
  topic: "цена кастома",
  context_excerpt: "",
  proposed_answer: "Уточню у команды…",
  answer_text: "",
  priority: 1,
  occurrences: 2,
  last_seen_at: new Date().toISOString(),
  human_active: false,
  kind: "normal",
  snooze_until: null,
  muted_until: null,
  awaiting_redraft: false,
  resolved_reason: "",
  ...over,
});

test("opaque oe/or callback tokens stay within Telegram 64-byte limit", async () => {
  const store = memoryAiCbStore();
  const { data } = await bindCb(store, {
    kind: "esc",
    ownerId: "1",
    payload: { a: "approve", id: "a1b2c3d4-1111-4222-8333-444455556666" },
  });
  assert.ok(Buffer.byteLength(data, "utf8") <= 64);
  const parsed = parseCbData(data);
  assert.equal(parsed?.kind, "esc");
  const again = await store.get(parsed!.id, "1");
  assert.equal(again?.payload.a, "approve");
  assert.equal(formatCbData("rule", "x".repeat(22))?.startsWith("or:"), true);
});

test("money/legal heuristic flags refund-like escalations", () => {
  assert.equal(isMoneyOrLegalTopic(baseEsc({ question: "хочу refund" })), true);
  assert.equal(isMoneyOrLegalTopic(baseEsc({ dispute_id: "d1" })), true);
  assert.equal(isMoneyOrLegalTopic(baseEsc({ priority: 0 })), true);
  assert.equal(isMoneyOrLegalTopic(baseEsc()), false);
});

test("escalation queue filter/sort + card HTML escapes untrusted text", () => {
  const items = [
    baseEsc({ id: "1", occurrences: 5, last_seen_at: "2026-12-07T08:00:00Z" }),
    baseEsc({
      id: "2",
      question: "<script>alert(1)</script>",
      snooze_until: "2099-01-01T00:00:00Z",
      last_seen_at: "2026-12-07T09:00:00Z",
    }),
    baseEsc({ id: "3", human_active: true, last_seen_at: "2026-12-07T07:00:00Z" }),
  ];
  assert.equal(filterEscalations(items, "snoozed", "1").length, 1);
  assert.equal(filterEscalations(items, "open", "1").some((e) => e.id === "2"), false);
  assert.equal(sortEscalations(items, "hot")[0].id, "1");
  const html = formatEscalationBody(items[1]);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>alert"));
  assert.equal(escShortId(items[0].id).startsWith("ESC-"), true);
});

test("rules card + wizard snapshot defaults are dry-run", () => {
  const rule: AiRoutingRule = {
    rule_id: "7f3a1111-1111-4111-8111-111111111111",
    assistant: "all",
    name: "Refund→human",
    priority: 100,
    stop_processing: true,
    enabled: true,
    dry_run: true,
    match_json: { money_like: true, intent_any: ["refund_or_chargeback"] },
    actions_json: { force_human: true },
    guidance_text: "no refunds",
    tags: ["money"],
    version: 3,
    created_at: "2026-12-07T08:00:00Z",
  };
  const card = formatRuleCard(rule);
  assert.ok(card.includes("dry-run"));
  assert.ok(card.includes(ruleShortId(rule.rule_id)));
  const money = filterRules([rule], "money");
  assert.equal(money.length, 1);
  assert.equal(sortRules([rule], "priority")[0].priority, 100);
  const snap = snapshotFromRule(rule);
  assert.equal(snap.actions.force_human, true);
  assert.equal(defaultWizardSnapshot().dry_run, true);
});

test("templates fill server-side vars and flow store works", async () => {
  const t = listTemplates()[0];
  assert.ok(t.body.includes("{{") || t.title);
  assert.equal(fillTemplate("Hi {{order_ref}}", { order_ref: "B-1" }), "Hi B-1");
  const store = memoryAiFlowStore();
  await startFlow(store, "42", "esc_edit", { id: "x" }, Date.now());
  const got = await store.get("42");
  assert.equal(got?.kind, "esc_edit");
});

test("owner commands include AI console and events parse ai.escalation.opened", () => {
  const names = OWNER_COMMANDS.map((c) => c.command);
  assert.ok(names.includes("escalations"));
  assert.ok(names.includes("ai_rules"));
  assert.ok(names.includes("ai_audit"));
  assert.ok(OWNER_EVENT_TYPES.includes("ai.escalation.opened"));
  const ev = parseOwnerEvent({
    event_id: "e1",
    type: "ai.escalation.opened",
    severity: "P1",
    occurred_at: "2026-12-07T08:00:00Z",
    data: { escalation_id: "abc", topic: "price", question: "ok?" },
  });
  assert.ok(ev);
  const text = formatOwnerEvent(ev!);
  assert.ok(text.includes("AI-эскалация"));
});

test("minutesUntilMorningJerusalem returns positive minutes", () => {
  const m = minutesUntilMorningJerusalem(new Date("2026-12-07T12:00:00Z"));
  assert.ok(m > 0 && m <= 24 * 60);
});

test("non-owner callback is ignored (fail-closed)", async () => {
  const { handleEscalationCallback, defaultOwnerAiEscDeps } = await import("./escalationFlow.js");
  const deps = {
    ...defaultOwnerAiEscDeps(),
    cbStore: memoryAiCbStore(),
    flowStore: memoryAiFlowStore(),
    list: async () => {
      throw new Error("must not call list for non-owner");
    },
  };
  const answered: unknown[] = [];
  const ctx = {
    from: { id: 999001, is_bot: false },
    chat: { id: 999001, type: "private" },
    callbackQuery: { data: "oe:home", id: "1", message: { text: "" } },
    answerCallbackQuery: async (p: unknown) => {
      answered.push(p);
    },
  };
  const handled = await handleEscalationCallback(ctx as never, ["390914758"], deps);
  assert.equal(handled, false);
  assert.equal(answered.length, 0);
});
