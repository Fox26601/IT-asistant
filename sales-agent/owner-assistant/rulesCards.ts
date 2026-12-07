import { InlineKeyboard } from "grammy";
import {
  parseRuleActions,
  parseRuleMatch,
  ruleShortId,
  type AiRoutingRule,
  type AiRuleSnapshot,
  type AiRuleVersion,
} from "./aiOwnerApi.js";
import { escapeHtml, htmlCode, htmlQuote, htmlSafe, safeIso, safeText } from "./textSafety.js";

export type RulesFilter = "all" | "active" | "dry_run" | "off" | "money" | "conflicts";
export type RulesAssistantFilter = "all" | "booking" | "customs" | "sales_agent";
export type RulesSort = "priority" | "updated" | "hits";

export function filterRules(rules: AiRoutingRule[], filter: RulesFilter): AiRoutingRule[] {
  switch (filter) {
    case "active":
      return rules.filter((r) => r.enabled && !r.dry_run);
    case "dry_run":
      return rules.filter((r) => r.dry_run && r.enabled);
    case "off":
      return rules.filter((r) => !r.enabled);
    case "money":
      return rules.filter((r) => {
        const m = parseRuleMatch(r.match_json);
        const tags = r.tags || [];
        return m.money_like === true || tags.includes("money") || (m.intent_any || []).includes("refund_or_chargeback");
      });
    default:
      return rules;
  }
}

export function sortRules(rules: AiRoutingRule[], sort: RulesSort): AiRoutingRule[] {
  const copy = [...rules];
  if (sort === "updated") {
    return copy.sort((a, b) => Date.parse(b.updated_at || b.created_at) - Date.parse(a.updated_at || a.created_at));
  }
  return copy.sort((a, b) => b.priority - a.priority || Date.parse(a.created_at) - Date.parse(b.created_at));
}

export function formatRuleCard(rule: AiRoutingRule): string {
  const match = parseRuleMatch(rule.match_json);
  const actions = parseRuleActions(rule.actions_json);
  const state = !rule.enabled ? "⏸ off" : rule.dry_run ? "🧪 dry-run" : "🟢 active";
  const lines = [
    `<b>${htmlCode(ruleShortId(rule.rule_id), 16)}</b> · v${rule.version} · ${state}`,
    `Имя: ${htmlSafe(rule.name, 80)}`,
    `Assistant: ${htmlSafe(rule.assistant, 20)} · Priority: ${rule.priority}`,
    `Stop: ${rule.stop_processing ? "yes" : "no"}`,
  ];
  const matchBits: string[] = [];
  if (match.money_like != null) matchBits.push(`money_like=${match.money_like}`);
  if (match.intent_any?.length) matchBits.push(`intent=${match.intent_any.join(",")}`);
  if (match.keywords_any?.length) matchBits.push(`kw=${match.keywords_any.join("|")}`);
  lines.push(`Match: ${htmlSafe(matchBits.join("; ") || "—", 200)}`);
  const actBits: string[] = [];
  if (actions.force_human) actBits.push("force_human");
  if (actions.auto_approve) actBits.push("auto_approve");
  if (rule.guidance_text) actBits.push("guidance");
  lines.push(`Action: ${htmlSafe(actBits.join(", ") || "—", 120)}`);
  if (rule.tags?.length) lines.push(`Tags: ${htmlSafe(rule.tags.join(", "), 80)}`);
  if (rule.guidance_text) {
    lines.push("Guidance:");
    lines.push(htmlQuote(escapeHtml(safeText(rule.guidance_text, 400)), true));
  }
  return lines.join("\n");
}

export async function buildRulesListCard(opts: {
  rules: AiRoutingRule[];
  page: number;
  filter: RulesFilter;
  assistant: RulesAssistantFilter;
  sort: RulesSort;
  bind: (payload: Record<string, unknown>) => Promise<string>;
}): Promise<{ text: string; replyMarkup: InlineKeyboard }> {
  let rules = opts.rules;
  if (opts.assistant !== "all") {
    rules = rules.filter((r) => r.assistant === opts.assistant || r.assistant === "all");
  }
  rules = sortRules(filterRules(rules, opts.filter), opts.sort);
  const total = opts.rules.length;
  const on = opts.rules.filter((r) => r.enabled).length;
  const dry = opts.rules.filter((r) => r.dry_run && r.enabled).length;

  const lines = [
    `<b>📋 AI Rules</b> · ${total} total · ${on} on · ${dry} dry-run`,
    `Filter: ${opts.filter} · Assistant: ${opts.assistant}`,
  ];

  const pageSize = 1;
  const totalPages = Math.max(1, Math.ceil(rules.length / pageSize));
  const page = Math.max(0, Math.min(opts.page, totalPages - 1));

  const kb = new InlineKeyboard();

  if (!rules.length) {
    lines.push("", "Правил нет — создай первое.");
  } else {
    const rule = rules[page];
    lines.push("", formatRuleCard(rule));
    kb.text("✏️", await opts.bind({ a: "open", id: rule.rule_id }))
      .text("🎯 Match", await opts.bind({ a: "edit_match", id: rule.rule_id }))
      .text("⚡ Action", await opts.bind({ a: "edit_actions", id: rule.rule_id }))
      .row()
      .text("⬆️", await opts.bind({ a: "prio", id: rule.rule_id, d: 10 }))
      .text("⬇️", await opts.bind({ a: "prio", id: rule.rule_id, d: -10 }))
      .text(rule.enabled ? "⏸ Выкл" : "▶️ Вкл", await opts.bind({ a: "toggle", id: rule.rule_id }))
      .text("🧪 Test", await opts.bind({ a: "test", id: rule.rule_id }))
      .row()
      .text("📜 Версии", await opts.bind({ a: "versions", id: rule.rule_id }))
      .text("⚠️ Conflicts", await opts.bind({ a: "conflicts" }))
      .text("📤 Export", await opts.bind({ a: "export_one", id: rule.rule_id }))
      .row()
      .text(
        { text: "🗑 Archive", style: "danger" },
        await opts.bind({ a: "archive", id: rule.rule_id })
      );
  }

  kb.row()
    .text("➕ Создать", await opts.bind({ a: "create" }))
    .text("🧪 Test", await opts.bind({ a: "test_blank" }))
    .text("⚠️ Conflicts", await opts.bind({ a: "conflicts" }))
    .row()
    .text("📥 Import", await opts.bind({ a: "import" }))
    .text("📤 Export", await opts.bind({ a: "export" }))
    .row();

  const prev = Math.max(0, page - 1);
  const next = Math.min(totalPages - 1, page + 1);
  kb.text(page > 0 ? "◀" : "·", page > 0 ? await opts.bind({ a: "page", p: prev, f: opts.filter, as: opts.assistant }) : "or:noop")
    .text(`${page + 1}/${totalPages}`, "or:noop")
    .text(page < totalPages - 1 ? "▶" : "·", page < totalPages - 1 ? await opts.bind({ a: "page", p: next, f: opts.filter, as: opts.assistant }) : "or:noop")
    .text("🔄", await opts.bind({ a: "page", p: page, f: opts.filter, as: opts.assistant }))
    .text("🏠", "ov:home");

  // Filters
  kb.row();
  for (const f of ["all", "active", "dry_run", "off", "money"] as RulesFilter[]) {
    kb.text(opts.filter === f ? `•${f}` : f, await opts.bind({ a: "page", p: 0, f, as: opts.assistant }));
  }

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function formatWizardStep(step: number, snap: AiRuleSnapshot, assistant: string): string {
  const lines = [`<b>Шаг ${step}/5 · Правило</b>`];
  switch (step) {
    case 1:
      lines.push("Имя и scope", `Имя: ${htmlSafe(snap.name || "(пусто)", 80)}`, `Assistant: ${htmlSafe(assistant, 20)}`);
      break;
    case 2: {
      const m = snap.match;
      lines.push(
        "Match",
        `money_like: ${m.money_like ?? "—"}`,
        `intent: ${(m.intent_any || []).join(", ") || "—"}`,
        `keywords: ${(m.keywords_any || []).join(", ") || "—"}`
      );
      break;
    }
    case 3: {
      const a = snap.actions;
      lines.push("Actions", `force_human: ${a.force_human ? "yes" : "no"}`, `auto_approve: ${a.auto_approve ? "yes" : "no"}`);
      if (snap.guidance_text) lines.push(`guidance: ${htmlSafe(snap.guidance_text, 120)}`);
      break;
    }
    case 4:
      lines.push(
        "Priority / stop / dry-run",
        `Priority: ${snap.priority}`,
        `Stop: ${snap.stop_processing ? "Да" : "Нет"}`,
        `Dry-run: ${snap.dry_run ? "Да" : "Нет"}`
      );
      break;
    default:
      lines.push(
        "Preview",
        htmlQuote(
          escapeHtml(
            [
              `name=${snap.name}`,
              `assistant=${assistant}`,
              `prio=${snap.priority}`,
              `stop=${snap.stop_processing}`,
              `dry_run=${snap.dry_run}`,
              `match=${JSON.stringify(snap.match)}`,
              `actions=${JSON.stringify(snap.actions)}`,
            ].join("\n")
          ),
          true
        )
      );
  }
  return lines.join("\n");
}

export function formatVersionsCard(ruleId: string, versions: AiRuleVersion[]): string {
  const lines = [`📜 Версии ${htmlCode(ruleShortId(ruleId), 16)}`];
  if (!versions.length) {
    lines.push("Версий пока нет (publish создаст v1).");
    return lines.join("\n");
  }
  for (const v of versions.slice(0, 8)) {
    const at = safeIso(v.created_at);
    lines.push(`v${v.version} · ${at ? at.slice(0, 10) : "?"} · ${safeText(v.message || "", 40)}`);
  }
  return lines.join("\n");
}

export function formatConflictsCard(
  conflicts: Array<{ code?: string; message?: string; rule_ids?: string[] }>
): string {
  const lines = [`⚠️ Conflicts · ${conflicts.length}`];
  if (!conflicts.length) {
    lines.push("Конфликтов не найдено.");
    return lines.join("\n");
  }
  conflicts.slice(0, 8).forEach((c, i) => {
    lines.push(`${i + 1}. ${safeText(c.code || "conflict", 40)}: ${safeText(c.message || "", 120)}`);
    if (c.rule_ids?.length) lines.push(`   rules: ${c.rule_ids.map((id) => ruleShortId(id)).join(", ")}`);
  });
  return lines.join("\n");
}
