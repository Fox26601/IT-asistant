import { InlineKeyboard, type Context } from "grammy";
import { config } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { redactSecrets } from "../shared/security/redact.js";
import { safeAnswerCallback, safeEditCard } from "./actionCallbacks.js";
import { replyHtmlCard } from "./cardsCallbacks.js";
import {
  defaultWizardSnapshot,
  pgAiFlowStore,
  startFlow,
  type AiFlowStore,
  type RuleWizardState,
} from "./aiFlowState.js";
import {
  bindCb,
  parseCbData,
  pgAiCbStore,
  type AiCbStore,
} from "./aiOpaqueTokens.js";
import {
  createAiRuleDraft,
  exportAiRules,
  fetchAiEscalationDetail,
  fetchAiEscalations,
  fetchAiRuleDetail,
  fetchAiRules,
  fetchAiRuleVersions,
  importAiRulesIssue,
  ownerApiErrorText,
  ruleShortId,
  runAiAction,
  snapshotFromRule,
  testAiRule,
  updateAiRuleDraft,
  confirmAiAction,
  executeAiAction,
  type AiOwnerApiDeps,
  type AiRuleSnapshot,
  type AiRoutingRule,
} from "./aiOwnerApi.js";
import {
  buildRulesListCard,
  formatConflictsCard,
  formatRuleCard,
  formatVersionsCard,
  formatWizardStep,
  type RulesAssistantFilter,
  type RulesFilter,
} from "./rulesCards.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import { escapeHtml, htmlQuote, safeText } from "./textSafety.js";
import { LINK_PREVIEW_OFF } from "./textSafety.js";

export type OwnerAiRulesDeps = {
  assistantEnabled: boolean;
  cbStore: AiCbStore;
  flowStore: AiFlowStore;
  list(ownerId: string, assistant?: string): Promise<AiRoutingRule[]>;
  detail(ownerId: string, ruleId: string): Promise<AiRoutingRule>;
  versions(ownerId: string, ruleId: string): Promise<import("./aiOwnerApi.js").AiRuleVersion[]>;
  createDraft(ownerId: string, assistant: string, snap: AiRuleSnapshot): Promise<string>;
  updateDraft(ownerId: string, ruleId: string, snap: AiRuleSnapshot): Promise<void>;
  test(
    ownerId: string,
    snap: AiRuleSnapshot,
    ctx: { assistant: string; question: string; topic?: string; context_excerpt?: string; proposed_answer?: string }
  ): Promise<{ result: Record<string, unknown>; conflicts: Array<{ code?: string; message?: string }>; publish_blocked: boolean }>;
  export(ownerId: string, assistant?: string): Promise<{ schema_version: number; exported_at: string; rules: unknown[] }>;
  importIssue(ownerId: string, bundle: { schema_version: number; rules: unknown[] }): Promise<import("./aiOwnerApi.js").AiIssueResult>;
  runAction: typeof runAiAction;
  confirm: typeof confirmAiAction;
  execute: typeof executeAiAction;
  checkRateLimit?(ownerId: string): Promise<boolean>;
  apiDeps?: AiOwnerApiDeps;
};

export function defaultOwnerAiRulesDeps(): OwnerAiRulesDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    cbStore: pgAiCbStore,
    flowStore: pgAiFlowStore,
    list: (id, asst) => fetchAiRules(id, asst ?? "all"),
    detail: (id, ruleId) => fetchAiRuleDetail(id, ruleId),
    versions: (id, ruleId) => fetchAiRuleVersions(id, ruleId),
    createDraft: (id, asst, snap) => createAiRuleDraft(id, asst, snap),
    updateDraft: (id, ruleId, snap) => updateAiRuleDraft(id, ruleId, snap),
    test: (id, snap, ctx) => testAiRule(id, snap, ctx),
    export: (id, asst) => exportAiRules(id, asst ?? "all"),
    importIssue: (id, bundle) => importAiRulesIssue(id, bundle),
    runAction: (ownerId, action, payload, opts) => runAiAction(ownerId, action, payload, opts),
    confirm: (id, tok) => confirmAiAction(id, tok),
    execute: (id, tok, key) => executeAiAction(id, tok, key),
    checkRateLimit: config.databaseUrl
      ? (id) => checkOwnerRateLimit(`tg_ai_rules:${id}`, 40, 60)
      : undefined,
  };
}

async function binder(deps: OwnerAiRulesDeps, ownerId: string) {
  return async (payload: Record<string, unknown>) => {
    const { data } = await bindCb(deps.cbStore, { kind: "rule", ownerId, payload });
    return data;
  };
}

function asFilter(v: unknown): RulesFilter {
  return v === "active" || v === "dry_run" || v === "off" || v === "money" || v === "conflicts" || v === "all"
    ? v
    : "all";
}

function asAssistant(v: unknown): RulesAssistantFilter {
  return v === "booking" || v === "customs" || v === "sales_agent" || v === "all" ? v : "all";
}

async function showRulesList(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiRulesDeps,
  opts: { page?: number; filter?: RulesFilter; assistant?: RulesAssistantFilter } = {}
): Promise<void> {
  const rules = await deps.list(ownerId, opts.assistant ?? "all");
  const card = await buildRulesListCard({
    rules,
    page: opts.page ?? 0,
    filter: opts.filter ?? "all",
    assistant: opts.assistant ?? "all",
    sort: "priority",
    bind: await binder(deps, ownerId),
  });
  if (ctx.callbackQuery) await safeEditCard(ctx, card.text, card.replyMarkup);
  else await replyHtmlCard(ctx, card);
}

export async function handleAiRulesCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiRulesDeps
): Promise<void> {
  const flow = await deps.flowStore.get(ownerId);
  if (flow?.kind === "rule_wizard") {
    const step = Number(flow.payload.step) || 1;
    const snap = (flow.payload.snapshot as AiRuleSnapshot) || defaultWizardSnapshot();
    const assistant = String(flow.payload.assistant || "all");
    await replyWizard(ctx, ownerId, deps, step as 1 | 2 | 3 | 4 | 5, snap, assistant, String(flow.payload.editRuleId || ""));
    return;
  }
  await showRulesList(ctx, ownerId, deps);
}

export async function handleAiRuleCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiRulesDeps
): Promise<void> {
  const raw = (ctx.match?.toString() ?? "").trim();
  if (!raw || raw === "create") {
    await startWizard(ownerId, deps);
    await handleAiRulesCommand(ctx, ownerId, deps);
    return;
  }
  const needle = raw.replace(/^RULE-/i, "").toLowerCase();
  const rules = await deps.list(ownerId);
  const matches = rules.filter(
    (r) => r.rule_id.toLowerCase() === raw.toLowerCase() || r.rule_id.toLowerCase().endsWith(needle)
  );
  if (matches.length !== 1) {
    await ctx.reply(matches.length ? "Реф неоднозначный." : "Правило не найдено.");
    return;
  }
  const rule = matches[0];
  const bind = await binder(deps, ownerId);
  const kb = new InlineKeyboard()
    .text("📜 Версии", await bind({ a: "versions", id: rule.rule_id }))
    .text("🧪 Test", await bind({ a: "test", id: rule.rule_id }))
    .text("🟢 Publish", await bind({ a: "publish", id: rule.rule_id }))
    .row()
    .text("📋 Список", await bind({ a: "page", p: 0 }));
  await replyHtmlCard(ctx, { text: formatRuleCard(rule), replyMarkup: kb });
}

async function startWizard(
  ownerId: string,
  deps: OwnerAiRulesDeps,
  over: Partial<RuleWizardState> = {}
): Promise<void> {
  await startFlow(deps.flowStore, ownerId, "rule_wizard", {
    step: over.step ?? 1,
    assistant: over.assistant ?? "all",
    snapshot: over.snapshot ?? defaultWizardSnapshot(),
    ...(over.editRuleId ? { editRuleId: over.editRuleId } : {}),
  });
}

async function replyWizard(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiRulesDeps,
  step: 1 | 2 | 3 | 4 | 5,
  snap: AiRuleSnapshot,
  assistant: string,
  editRuleId: string
): Promise<void> {
  const bind = await binder(deps, ownerId);
  const kb = new InlineKeyboard();
  const text = formatWizardStep(step, snap, assistant);

  if (step === 1) {
    kb.text("all", await bind({ a: "wiz_asst", v: "all" }))
      .text("booking", await bind({ a: "wiz_asst", v: "booking" }))
      .text("customs", await bind({ a: "wiz_asst", v: "customs" }))
      .text("sales", await bind({ a: "wiz_asst", v: "sales_agent" }))
      .row()
      .text("Дальше ▶", await bind({ a: "wiz_next" }))
      .text("❌", await bind({ a: "wiz_cancel" }));
    if (ctx.callbackQuery) await safeEditCard(ctx, text + "\n\nПришли имя правила текстом или выбери assistant.", kb);
    else await replyHtmlCard(ctx, { text: text + "\n\nПришли имя правила текстом или выбери assistant.", replyMarkup: kb });
    return;
  }
  if (step === 2) {
    kb.text("＋ money", await bind({ a: "wiz_match", k: "money" }))
      .text("＋ refund intent", await bind({ a: "wiz_match", k: "intent_refund" }))
      .text("＋ handoff", await bind({ a: "wiz_match", k: "intent_handoff" }))
      .row()
      .text("Дальше ▶", await bind({ a: "wiz_next" }))
      .text("◀ Назад", await bind({ a: "wiz_back" }));
    await (ctx.callbackQuery ? safeEditCard(ctx, text + "\n\nKeywords: пришли список через запятую.", kb) : replyHtmlCard(ctx, { text: text + "\n\nKeywords: пришли список через запятую.", replyMarkup: kb }));
    return;
  }
  if (step === 3) {
    kb.text("＋ force_human", await bind({ a: "wiz_act", k: "force_human" }))
      .text("＋ auto_approve", await bind({ a: "wiz_act", k: "auto_approve" }))
      .row()
      .text("Дальше ▶", await bind({ a: "wiz_next" }))
      .text("◀ Назад", await bind({ a: "wiz_back" }));
    await (ctx.callbackQuery ? safeEditCard(ctx, text, kb) : replyHtmlCard(ctx, { text, replyMarkup: kb }));
    return;
  }
  if (step === 4) {
    kb.text("＋10", await bind({ a: "wiz_prio", d: 10 }))
      .text("－10", await bind({ a: "wiz_prio", d: -10 }))
      .text(snap.stop_processing ? "Stop: Да" : "Stop: Нет", await bind({ a: "wiz_stop" }))
      .text(snap.dry_run ? "Dry: Да" : "Dry: Нет", await bind({ a: "wiz_dry" }))
      .row()
      .text("Дальше ▶", await bind({ a: "wiz_next" }))
      .text("◀ Назад", await bind({ a: "wiz_back" }));
    await (ctx.callbackQuery ? safeEditCard(ctx, text, kb) : replyHtmlCard(ctx, { text, replyMarkup: kb }));
    return;
  }
  // step 5
  kb.text("🧪 Test сейчас", await bind({ a: "wiz_test" }))
    .text({ text: "🟢 Publish dry-run", style: "success" }, await bind({ a: "wiz_publish", id: editRuleId }))
    .row()
    .text("❌", await bind({ a: "wiz_cancel" }))
    .text("◀ Назад", await bind({ a: "wiz_back" }));
  await (ctx.callbackQuery ? safeEditCard(ctx, text, kb) : replyHtmlCard(ctx, { text, replyMarkup: kb }));
}

export async function handleAiTestCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiRulesDeps
): Promise<void> {
  const raw = (ctx.match?.toString() ?? "").trim();
  if (!raw) {
    await startFlow(deps.flowStore, ownerId, "rule_test_text", {});
    await ctx.reply("🧪 Пришли текст клиента для dry-run одним сообщением. /cancel — отмена.");
    return;
  }
  // ESC ref or free text
  let question = raw;
  let topic = "";
  let proposed = "";
  let assistant = "all";
  if (/^ESC-/i.test(raw) || /^[0-9a-f-]{8,}$/i.test(raw)) {
    const needle = raw.replace(/^ESC-/i, "").toLowerCase();
    try {
      const items = await fetchAiEscalations(ownerId, { limit: 40 });
      const match = items.items.find((e) => e.id.toLowerCase().endsWith(needle) || e.id.toLowerCase() === needle);
      const esc = match
        ? match
        : /^[0-9a-f-]{36}$/i.test(raw)
          ? await fetchAiEscalationDetail(ownerId, raw)
          : null;
      if (esc) {
        question = esc.question;
        topic = esc.topic;
        proposed = esc.proposed_answer;
        assistant = esc.assistant || "all";
      }
    } catch {
      /* fall through with raw text */
    }
  }
  const rules = await deps.list(ownerId, assistant);
  const lines = [
    "<b>🧪 Dry-run</b>",
    `Вход: 「${safeText(question, 200)}」`,
    "",
    "Matched:",
  ];
  let any = false;
  for (const rule of rules.filter((r) => r.enabled)) {
    const snap = snapshotFromRule(rule);
    const out = await deps.test(ownerId, snap, {
      assistant,
      question,
      topic,
      proposed_answer: proposed,
    });
    const matched = Boolean(out.result.matched);
    if (!matched) continue;
    any = true;
    const would = Array.isArray(out.result.would_actions)
      ? (out.result.would_actions as string[]).join(", ")
      : "";
    lines.push(
      `• ${ruleShortId(rule.rule_id)} p${rule.priority} ${matched ? "✅" : ""} ${would}${snap.stop_processing ? " · stop" : ""}`
    );
    if (out.conflicts.length) {
      lines.push(`  conflicts: ${out.conflicts.map((c) => c.code).join(", ")}`);
    }
  }
  if (!any) lines.push("• ничего не сматчилось");
  await ctx.reply(lines.join("\n"), { parse_mode: "HTML", link_preview_options: LINK_PREVIEW_OFF });
}

async function rateLimited(ownerId: string, deps: OwnerAiRulesDeps): Promise<boolean> {
  if (!deps.checkRateLimit) return false;
  try {
    return !(await deps.checkRateLimit(ownerId));
  } catch {
    return false;
  }
}

export async function handleRulesCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerAiRulesDeps
): Promise<boolean> {
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return false;
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data) return false;
  if (data === "or:noop") {
    await safeAnswerCallback(ctx);
    return true;
  }
  if (data === "or:home") {
    await safeAnswerCallback(ctx);
    await showRulesList(ctx, String(ctx.from!.id), deps);
    return true;
  }
  if (!data.startsWith("or:")) return false;

  const ownerId = String(ctx.from!.id);
  const parsed = parseCbData(data);
  if (!parsed || parsed.kind !== "rule") {
    await safeAnswerCallback(ctx, { text: "Неизвестная кнопка", show_alert: true });
    return true;
  }
  const token = await deps.cbStore.get(parsed.id, ownerId);
  if (!token) {
    await safeAnswerCallback(ctx, { text: "Кнопка устарела", show_alert: true });
    return true;
  }
  if (!deps.assistantEnabled && !["page", "open", "versions", "conflicts", "export", "export_one", "test", "test_blank"].includes(String(token.payload.a))) {
    await safeAnswerCallback(ctx, {
      text: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
      show_alert: true,
    });
    return true;
  }
  if (await rateLimited(ownerId, deps)) {
    await safeAnswerCallback(ctx, { text: "Слишком много нажатий.", show_alert: true });
    return true;
  }

  const p = token.payload;
  const action = String(p.a || "");

  try {
    switch (action) {
      case "page":
        await safeAnswerCallback(ctx);
        await showRulesList(ctx, ownerId, deps, {
          page: Number(p.p) || 0,
          filter: asFilter(p.f),
          assistant: asAssistant(p.as),
        });
        return true;

      case "create":
        await startWizard(ownerId, deps);
        await safeAnswerCallback(ctx, { text: "Wizard" });
        await handleAiRulesCommand(ctx, ownerId, deps);
        return true;

      case "open": {
        const rule = await deps.detail(ownerId, String(p.id));
        const bind = await binder(deps, ownerId);
        const kb = new InlineKeyboard()
          .text("🟢 Publish", await bind({ a: "publish", id: rule.rule_id }))
          .text("🧪", await bind({ a: "test", id: rule.rule_id }))
          .text("📜", await bind({ a: "versions", id: rule.rule_id }))
          .row()
          .text("📋", await bind({ a: "page", p: 0 }));
        await safeAnswerCallback(ctx);
        await safeEditCard(ctx, formatRuleCard(rule), kb);
        return true;
      }

      case "toggle": {
        const rule = await deps.detail(ownerId, String(p.id));
        const snap = snapshotFromRule(rule);
        snap.enabled = !snap.enabled;
        await deps.updateDraft(ownerId, rule.rule_id, snap);
        await deps.runAction(ownerId, "ai.rule.publish", {
          rule_id: rule.rule_id,
          snapshot: snap,
        });
        await safeAnswerCallback(ctx, { text: snap.enabled ? "Включено" : "Выключено" });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      case "prio": {
        const rule = await deps.detail(ownerId, String(p.id));
        const snap = snapshotFromRule(rule);
        snap.priority = Math.max(0, snap.priority + (Number(p.d) || 0));
        await deps.updateDraft(ownerId, rule.rule_id, snap);
        await deps.runAction(ownerId, "ai.rule.publish", {
          rule_id: rule.rule_id,
          snapshot: snap,
        });
        await safeAnswerCallback(ctx, { text: `Priority ${snap.priority}` });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      case "edit_match":
      case "edit_actions": {
        const rule = await deps.detail(ownerId, String(p.id));
        await startWizard(ownerId, deps, {
          step: action === "edit_match" ? 2 : 3,
          assistant: rule.assistant as RulesAssistantFilter,
          snapshot: snapshotFromRule(rule),
          editRuleId: rule.rule_id,
        });
        await safeAnswerCallback(ctx);
        await handleAiRulesCommand(ctx, ownerId, deps);
        return true;
      }

      case "versions": {
        const ruleId = String(p.id);
        const versions = await deps.versions(ownerId, ruleId);
        const bind = await binder(deps, ownerId);
        const kb = new InlineKeyboard();
        for (const v of versions.slice(0, 5)) {
          kb.text(`Откат v${v.version}`, await bind({ a: "rollback", id: ruleId, v: v.version })).row();
        }
        kb.text("📋", await bind({ a: "page", p: 0 }));
        await safeAnswerCallback(ctx);
        await safeEditCard(ctx, formatVersionsCard(ruleId, versions), kb);
        return true;
      }

      case "rollback": {
        const ruleId = String(p.id);
        const toVersion = Number(p.v) || 0;
        const bind = await binder(deps, ownerId);
        const kb = new InlineKeyboard()
          .text(
            { text: "🔴 Да, откатить", style: "danger" },
            await bind({ a: "rollback_go", id: ruleId, v: toVersion })
          )
          .text("Отмена", await bind({ a: "versions", id: ruleId }));
        await safeAnswerCallback(ctx, { text: "Подтверждение" });
        await safeEditCard(ctx, `⚠️ Откатить ${ruleShortId(ruleId)} на v${toVersion}? Создастся новая версия.`, kb);
        return true;
      }

      case "rollback_go":
        await deps.runAction(
          ownerId,
          "ai.rule.rollback",
          { rule_id: String(p.id), to_version: Number(p.v) },
          { forceConfirm: true }
        );
        await safeAnswerCallback(ctx, { text: "↩️ Откат применён" });
        await showRulesList(ctx, ownerId, deps);
        return true;

      case "publish": {
        const rule = await deps.detail(ownerId, String(p.id));
        const snap = snapshotFromRule(rule);
        const dangerous = !snap.dry_run || Boolean(snap.actions.auto_approve) || Boolean(snap.actions.force_human);
        if (dangerous) {
          const bind = await binder(deps, ownerId);
          const kb = new InlineKeyboard()
            .text(
              { text: "🔴 Publish", style: "danger" },
              await bind({ a: "publish_go", id: rule.rule_id })
            )
            .text("Отмена", await bind({ a: "open", id: rule.rule_id }));
          await safeAnswerCallback(ctx, { text: "2-step" });
          await safeEditCard(
            ctx,
            [
              "⚠️ Publish правила",
              `dry-run: ${snap.dry_run}`,
              `force_human: ${Boolean(snap.actions.force_human)}`,
              `auto_approve: ${Boolean(snap.actions.auto_approve)}`,
            ].join("\n"),
            kb
          );
          return true;
        }
        await deps.runAction(ownerId, "ai.rule.publish", {
          rule_id: rule.rule_id,
          snapshot: snap,
        });
        await safeAnswerCallback(ctx, {
          text: snap.dry_run ? "🧪 Правило опубликовано (dry-run)" : "🟢 Правило в бою",
        });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      case "publish_go": {
        const rule = await deps.detail(ownerId, String(p.id));
        const snap = snapshotFromRule(rule);
        await deps.runAction(
          ownerId,
          "ai.rule.publish",
          { rule_id: rule.rule_id, snapshot: snap },
          { forceConfirm: true }
        );
        await safeAnswerCallback(ctx, {
          text: snap.dry_run ? "🧪 Правило опубликовано (dry-run)" : "🟢 Правило в бою",
        });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      case "archive": {
        const rule = await deps.detail(ownerId, String(p.id));
        const snap = snapshotFromRule(rule);
        snap.enabled = false;
        await deps.updateDraft(ownerId, rule.rule_id, snap);
        await deps.runAction(
          ownerId,
          "ai.rule.publish",
          { rule_id: rule.rule_id, snapshot: snap },
          { forceConfirm: true }
        );
        await safeAnswerCallback(ctx, { text: "Архивировано (disabled)" });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      case "conflicts": {
        // Client-side conflict scan via test across pairs (HF has no dedicated conflicts GET yet).
        // TODO(HF): GET /api/owner/ai/rules/conflicts
        const rules = await deps.list(ownerId);
        const conflicts: Array<{ code?: string; message?: string; rule_ids?: string[] }> = [];
        for (const rule of rules.filter((r) => r.enabled)) {
          const out = await deps.test(ownerId, snapshotFromRule(rule), {
            assistant: rule.assistant,
            question: "refund chargeback возврат денег",
            topic: "refund",
          });
          for (const c of out.conflicts) {
            conflicts.push({ ...c, rule_ids: [rule.rule_id] });
          }
          // money_unsafe heuristic
          const snap = snapshotFromRule(rule);
          if (snap.actions.auto_approve && (snap.match.money_like || (snap.match.intent_any || []).includes("refund_or_chargeback"))) {
            conflicts.push({
              code: "money_unsafe",
              message: "auto_approve + money intent",
              rule_ids: [rule.rule_id],
            });
          }
        }
        const bind = await binder(deps, ownerId);
        await safeAnswerCallback(ctx);
        await safeEditCard(
          ctx,
          formatConflictsCard(conflicts),
          new InlineKeyboard().text("🔄", await bind({ a: "conflicts" })).text("📋", await bind({ a: "page", p: 0 }))
        );
        return true;
      }

      case "test":
      case "test_blank": {
        if (action === "test" && p.id) {
          await safeAnswerCallback(ctx);
          await ctx.reply(`Для теста правила ${ruleShortId(String(p.id))}: /ai-test <текст или ESC-…>`);
          return true;
        }
        await safeAnswerCallback(ctx);
        await handleAiTestCommand(ctx, ownerId, deps);
        return true;
      }

      case "export":
      case "export_one": {
        const bundle = await deps.export(ownerId, "all");
        let rules = bundle.rules;
        if (action === "export_one" && p.id) {
          const all = await deps.list(ownerId);
          const rule = all.find((r) => r.rule_id === p.id);
          if (rule) {
            rules = [
              {
                assistant: rule.assistant,
                snapshot: snapshotFromRule(rule),
              },
            ];
          }
        }
        const json = JSON.stringify({ schema_version: bundle.schema_version || 1, rules }, null, 2);
        await safeAnswerCallback(ctx, { text: "Export" });
        await ctx.reply(
          `📤 Export (${Array.isArray(rules) ? rules.length : 0} rules)\n<pre>${escapeHtml(json.slice(0, 3500))}</pre>`,
          { parse_mode: "HTML" }
        );
        return true;
      }

      case "import":
        await startFlow(deps.flowStore, ownerId, "rule_import_wait", {});
        await safeAnswerCallback(ctx, { text: "Жду JSON" });
        await ctx.reply(
          "📥 Пришли файл .json или paste bundle `{schema_version, rules:[…]}`.\nИмпорт всегда dry-run. /cancel — отмена."
        );
        return true;

      case "import_confirm": {
        const flow = await deps.flowStore.get(ownerId);
        const tokenStr = typeof flow?.payload.token === "string" ? flow.payload.token : String(p.token || "");
        if (!tokenStr) {
          await safeAnswerCallback(ctx, { text: "Токен импорта потерян", show_alert: true });
          return true;
        }
        await deps.confirm(ownerId, tokenStr);
        await deps.execute(ownerId, tokenStr, `import:${ctx.callbackQuery?.id || Date.now()}`);
        await deps.flowStore.clear(ownerId);
        const n = Number(flow?.payload.rules_imported || p.n || 0);
        await safeAnswerCallback(ctx, { text: `📥 Импорт: ${n} правил (все dry-run)` });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      // Wizard actions
      case "wiz_asst": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        flow.payload.assistant = String(p.v || "all");
        await deps.flowStore.set(flow);
        await safeAnswerCallback(ctx, { text: String(p.v) });
        await replyWizard(
          ctx,
          ownerId,
          deps,
          1,
          flow.payload.snapshot as AiRuleSnapshot,
          String(flow.payload.assistant),
          String(flow.payload.editRuleId || "")
        );
        return true;
      }

      case "wiz_match": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        const snap = flow.payload.snapshot as AiRuleSnapshot;
        const k = String(p.k);
        if (k === "money") snap.match = { ...snap.match, money_like: true };
        if (k === "intent_refund") {
          snap.match = {
            ...snap.match,
            intent_any: Array.from(new Set([...(snap.match.intent_any || []), "refund_or_chargeback"])),
          };
        }
        if (k === "intent_handoff") {
          snap.match = {
            ...snap.match,
            intent_any: Array.from(new Set([...(snap.match.intent_any || []), "handoff_request"])),
          };
        }
        flow.payload.snapshot = snap;
        await deps.flowStore.set(flow);
        await safeAnswerCallback(ctx, { text: "Match +" });
        await replyWizard(ctx, ownerId, deps, 2, snap, String(flow.payload.assistant), String(flow.payload.editRuleId || ""));
        return true;
      }

      case "wiz_act": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        const snap = flow.payload.snapshot as AiRuleSnapshot;
        const k = String(p.k);
        if (k === "force_human") snap.actions = { ...snap.actions, force_human: true };
        if (k === "auto_approve") snap.actions = { ...snap.actions, auto_approve: true };
        flow.payload.snapshot = snap;
        await deps.flowStore.set(flow);
        await safeAnswerCallback(ctx, { text: "Action +" });
        await replyWizard(ctx, ownerId, deps, 3, snap, String(flow.payload.assistant), String(flow.payload.editRuleId || ""));
        return true;
      }

      case "wiz_prio": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        const snap = flow.payload.snapshot as AiRuleSnapshot;
        snap.priority = Math.max(0, snap.priority + (Number(p.d) || 0));
        flow.payload.snapshot = snap;
        await deps.flowStore.set(flow);
        await safeAnswerCallback(ctx, { text: String(snap.priority) });
        await replyWizard(ctx, ownerId, deps, 4, snap, String(flow.payload.assistant), String(flow.payload.editRuleId || ""));
        return true;
      }

      case "wiz_stop":
      case "wiz_dry": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        const snap = flow.payload.snapshot as AiRuleSnapshot;
        if (action === "wiz_stop") snap.stop_processing = !snap.stop_processing;
        else snap.dry_run = !snap.dry_run;
        flow.payload.snapshot = snap;
        await deps.flowStore.set(flow);
        await safeAnswerCallback(ctx);
        await replyWizard(ctx, ownerId, deps, 4, snap, String(flow.payload.assistant), String(flow.payload.editRuleId || ""));
        return true;
      }

      case "wiz_next":
      case "wiz_back": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        let step = Number(flow.payload.step) || 1;
        step = action === "wiz_next" ? Math.min(5, step + 1) : Math.max(1, step - 1);
        // validate before leaving step 1/3
        const snap = flow.payload.snapshot as AiRuleSnapshot;
        if (action === "wiz_next" && step === 2 && !snap.name.trim()) {
          await safeAnswerCallback(ctx, { text: "Сначала имя (текстом)", show_alert: true });
          return true;
        }
        if (action === "wiz_next" && step === 5) {
          const hasMatch =
            snap.match.money_like != null ||
            (snap.match.keywords_any && snap.match.keywords_any.length > 0) ||
            (snap.match.intent_any && snap.match.intent_any.length > 0);
          const hasAction =
            snap.actions.auto_approve || snap.actions.force_human || Boolean(snap.guidance_text?.trim());
          if (!hasMatch || !hasAction) {
            await safeAnswerCallback(ctx, {
              text: "Нужны match и action/guidance",
              show_alert: true,
            });
            return true;
          }
        }
        flow.payload.step = step;
        await deps.flowStore.set(flow);
        await safeAnswerCallback(ctx);
        await replyWizard(
          ctx,
          ownerId,
          deps,
          step as 1 | 2 | 3 | 4 | 5,
          snap,
          String(flow.payload.assistant),
          String(flow.payload.editRuleId || "")
        );
        return true;
      }

      case "wiz_cancel":
        await deps.flowStore.clear(ownerId);
        await safeAnswerCallback(ctx, { text: "Отменено" });
        await showRulesList(ctx, ownerId, deps);
        return true;

      case "wiz_test": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        const snap = flow.payload.snapshot as AiRuleSnapshot;
        const out = await deps.test(ownerId, snap, {
          assistant: String(flow.payload.assistant || "all"),
          question: "хочу refund на booking",
          topic: "refund",
        });
        await safeAnswerCallback(ctx);
        await ctx.reply(
          [
            "🧪 Dry-run",
            `matched=${Boolean(out.result.matched)}`,
            `would=${JSON.stringify(out.result.would_actions || [])}`,
            `conflicts=${out.conflicts.length}`,
            out.publish_blocked ? "⚠️ publish_blocked" : "ok",
          ].join("\n")
        );
        return true;
      }

      case "wiz_publish": {
        const flow = await deps.flowStore.get(ownerId);
        if (flow?.kind !== "rule_wizard") return true;
        const snap = { ...(flow.payload.snapshot as AiRuleSnapshot) };
        snap.dry_run = true; // default safe publish from wizard
        const assistant = String(flow.payload.assistant || "all");
        let ruleId = String(flow.payload.editRuleId || p.id || "");
        if (!ruleId) {
          ruleId = await deps.createDraft(ownerId, assistant, snap);
        } else {
          await deps.updateDraft(ownerId, ruleId, snap);
        }
        await deps.runAction(ownerId, "ai.rule.publish", {
          rule_id: ruleId,
          snapshot: snap,
        });
        await deps.flowStore.clear(ownerId);
        await safeAnswerCallback(ctx, { text: "🧪 Правило опубликовано (dry-run)" });
        await showRulesList(ctx, ownerId, deps);
        return true;
      }

      default:
        await safeAnswerCallback(ctx, { text: "Неизвестное действие", show_alert: true });
        return true;
    }
  } catch (err) {
    console.warn("[aiRules] callback failed", redactSecrets(err));
    await safeAnswerCallback(ctx, { text: ownerApiErrorText(err), show_alert: true });
    return true;
  }
}

export async function handleRulesTextFlow(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerAiRulesDeps,
  text: string
): Promise<boolean> {
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return false;
  const ownerId = String(ctx.from!.id);
  const flow = await deps.flowStore.get(ownerId);
  if (!flow) return false;

  if (text.trim() === "/cancel") {
    if (flow.kind === "rule_wizard" || flow.kind === "rule_test_text" || flow.kind === "rule_import_wait") {
      await deps.flowStore.clear(ownerId);
      await ctx.reply("Отменено.");
      return true;
    }
    return false;
  }

  if (flow.kind === "rule_test_text") {
    await deps.flowStore.clear(ownerId);
    // reuse command with match
    (ctx as { match?: string }).match = text;
    await handleAiTestCommand(ctx, ownerId, deps);
    return true;
  }

  if (flow.kind === "rule_import_wait") {
    try {
      const bundle = JSON.parse(text) as { schema_version?: number; rules?: unknown[] };
      if (!Array.isArray(bundle.rules) || !bundle.rules.length) {
        await ctx.reply("Нужен JSON с полем rules[] (1–50).");
        return true;
      }
      const issued = await deps.importIssue(ownerId, {
        schema_version: bundle.schema_version || 1,
        rules: bundle.rules,
      });
      await startFlow(deps.flowStore, ownerId, "rule_import_wait", {
        token: issued.token,
        rules_imported: issued.rules_imported ?? bundle.rules.length,
      });
      const bind = await binder(deps, ownerId);
      const kb = new InlineKeyboard()
        .text(
          { text: "🔴 Импортировать (dry-run)", style: "danger" },
          await bind({
            a: "import_confirm",
            token: issued.token,
            n: issued.rules_imported ?? bundle.rules.length,
          })
        )
        .text("Отмена", await bind({ a: "page", p: 0 }));
      await ctx.reply(
        `Превью импорта: ${bundle.rules.length} правил (все будут dry-run).\nПодтверди 2-step.`,
        { reply_markup: kb }
      );
    } catch (err) {
      await ctx.reply(`Не удалось разобрать JSON: ${ownerApiErrorText(err)}`);
    }
    return true;
  }

  if (flow.kind === "rule_wizard") {
    const step = Number(flow.payload.step) || 1;
    const snap = flow.payload.snapshot as AiRuleSnapshot;
    if (step === 1) {
      snap.name = text.trim().slice(0, 80);
      flow.payload.snapshot = snap;
      await deps.flowStore.set(flow);
      await ctx.reply(`Имя: ${snap.name}`);
      return true;
    }
    if (step === 2) {
      const kws = text
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);
      if (kws.length) {
        snap.match = { ...snap.match, keywords_any: kws };
        flow.payload.snapshot = snap;
        await deps.flowStore.set(flow);
        await ctx.reply(`Keywords: ${kws.join(", ")}`);
      }
      return true;
    }
    if (step === 3) {
      snap.guidance_text = text.trim().slice(0, 1000);
      flow.payload.snapshot = snap;
      await deps.flowStore.set(flow);
      await ctx.reply("Guidance сохранён.");
      return true;
    }
  }

  return false;
}

/** Document upload for rules import. */
export async function handleRulesDocument(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerAiRulesDeps
): Promise<boolean> {
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return false;
  const ownerId = String(ctx.from!.id);
  const flow = await deps.flowStore.get(ownerId);
  if (flow?.kind !== "rule_import_wait") return false;
  const doc = ctx.message?.document;
  if (!doc) return false;
  try {
    const file = await ctx.api.getFile(doc.file_id);
    if (!file.file_path) {
      await ctx.reply("Не удалось скачать файл.");
      return true;
    }
    const url = `https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`;
    const res = await fetch(url);
    const text = await res.text();
    (ctx as { match?: string }).match = undefined;
    // reuse text import path
    return handleRulesTextFlow(ctx, ownerAllowlist, deps, text);
  } catch (err) {
    console.warn("[aiRules] document import failed", redactSecrets(err));
    await ctx.reply(ownerApiErrorText(err));
    return true;
  }
}
