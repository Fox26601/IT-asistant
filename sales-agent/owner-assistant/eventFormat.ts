import { InlineKeyboard } from "grammy";
import type { ActionButton } from "./ownerApi.js";
export type { ActionButton };
import { formatMoney, safeIso, safeText, shortRef } from "./textSafety.js";

export type OwnerEvent = {
  event_id: string;
  type: string;
  severity: "info" | "P1" | "P0";
  occurred_at: string;
  data: Record<string, unknown>;
};

export const OWNER_EVENT_TYPES = [
  "payment.paid",
  "payment.dispute",
  "dispute.opened",
  "dispute.collecting",
  "dispute.assembled",
  "dispute.submitted",
  "dispute.provider_updated",
  "dispute.resolved",
  "dispute.deadline_warning",
  "dispute.escalated",
  "dispute.stopped",
  "subscription.payment_failed",
  "subscription.cancelled",
  "physical_order.shipped",
  "physical_order.cancelled",
  "booking.confirmed",
  "booking.cancelled",
  "customs.accepted",
  "customs.fulfilled",
  "customs.cancelled",
  "intake.paused",
  "intake.resumed",
  "ai.escalation.opened",
  "ai.escalation.hot",
  "ai.escalation.answered",
  "ai.escalation.dismissed",
  "ai.rule.published",
  "ai.rule.disabled",
  "ai.rule.conflict",
  "ai.rule.hit_storm",
] as const;

const SEVERITIES = new Set(["info", "P1", "P0"]);

/** Strict envelope check; returns null for anything malformed. */
export function parseOwnerEvent(raw: unknown): OwnerEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const eventId = typeof o.event_id === "string" ? o.event_id.trim() : "";
  const type = typeof o.type === "string" ? o.type.trim() : "";
  const severity = typeof o.severity === "string" ? o.severity.trim() : "";
  if (!eventId || eventId.length > 200 || !type || type.length > 80) return null;
  if (!SEVERITIES.has(severity)) return null;
  const data =
    o.data && typeof o.data === "object" && !Array.isArray(o.data)
      ? (o.data as Record<string, unknown>)
      : {};
  return {
    event_id: eventId,
    type,
    severity: severity as OwnerEvent["severity"],
    occurred_at: typeof o.occurred_at === "string" ? o.occurred_at : "",
    data,
  };
}

const KIND_RU: Record<string, string> = {
  booking: "бронь",
  tip: "чаевые",
  customs: "кастом",
  physical: "физический заказ",
  subscription: "подписка",
  video: "видео",
  token_pack: "пакет токенов",
  live_ticket: "билет на лайв",
  live_donation: "донат на лайве",
  other: "платёж",
};

const DISPUTE_KIND_RU: Record<string, string> = {
  dispute: "Спор",
  chargeback: "Чарджбэк",
  reversal: "Реверс платежа",
  refund: "Возврат",
  partial_refund: "Частичный возврат",
};

function line(label: string, value: string): string | null {
  return value ? `${label}: ${value}` : null;
}

function amountLine(d: Record<string, unknown>): string | null {
  if (d.amount_minor === undefined || d.amount_minor === null) return null;
  return line("Сумма", formatMoney(d.amount_minor, d.currency));
}

function join(lines: Array<string | null>): string {
  return lines.filter((l): l is string => Boolean(l)).join("\n");
}

function prefix(sev: OwnerEvent["severity"], icon: string): string {
  if (sev === "P0") return "🚨 P0";
  if (sev === "P1") return "⚠️ P1";
  return icon;
}

/** Masked RU card. Every field is passed through safeText; unknown types give a bare marker. */
export function formatOwnerEvent(ev: OwnerEvent): string {
  const d = ev.data;
  const testTag = d.is_test ? " [TEST]" : "";
  switch (ev.type) {
    case "payment.paid": {
      const kind = KIND_RU[safeText(d.kind, 20)] ?? KIND_RU.other;
      return join([
        `${prefix(ev.severity, "💰")} Оплата${testTag}: ${kind}`,
        amountLine(d),
        line("Процессор", safeText(d.processor, 20)),
        line("Клиент", safeText(d.customer, 60)),
        line("Платёж", shortRef(d.payment_ref)),
        line("Заказ", d.order_id ? `${safeText(d.order_kind, 20)} …${shortRef(d.order_id)}` : ""),
      ]);
    }
    case "payment.dispute": {
      const title = DISPUTE_KIND_RU[safeText(d.dispute_kind, 20)] ?? "Спор по платежу";
      const isAuto = Boolean(d.auto_contest);
      return join([
        isAuto
          ? `${prefix(ev.severity, "🚨")} Шаг 1/6: ${title}${testTag} открыт (авто-оспаривание)`
          : `${prefix(ev.severity, "⚠️")} ${title}${testTag}`,
        amountLine(d),
        line("Статус", safeText(d.status, 30)),
        line("Причина", safeText(d.reason, 80)),
        line("Клиент", safeText(d.customer, 60)),
        line("Процессор", safeText(d.processor, 20)),
        line("Ref", shortRef(d.dispute_ref, 10)),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
        line("Ответить до", safeIso(d.response_due_at)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    }
    case "dispute.opened":
      return join([
        `${prefix(ev.severity, "🚨")} Шаг 1/6: Диспут открыт`,
        amountLine(d),
        line("Статус", safeText(d.status, 30)),
        line("Причина", safeText(d.reason, 80)),
        line("Клиент", safeText(d.customer, 60)),
        line("Процессор", safeText(d.processor, 20)),
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Ответить до", safeIso(d.response_due_at)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.collecting":
      return join([
        `${prefix(ev.severity, "🔍")} Шаг 2/6: Сбор доказательств по диспуту`,
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.assembled": {
      const files = Array.isArray(d.artifacts)
        ? d.artifacts
            .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            .slice(0, 6)
            .map((x) => safeText(x, 60))
            .join(", ")
        : "";
      return join([
        `${prefix(ev.severity, "📦")} Шаг 3/6: Пакет доказательств собран`,
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Файлы", files),
        d.blurred !== undefined ? line("Превью размыто", d.blurred ? "да" : "нет") : null,
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    }
    case "dispute.submitted":
      return join([
        `${prefix(ev.severity, "✅")} Шаг 4/6: Доказательства отправлены в PayPal`,
        amountLine(d),
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Idempotency Key", shortRef(d.submission_idempotency_key, 12)),
        line("PayPal Status", safeText(d.provider_status, 32)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.provider_updated":
      return join([
        `${prefix(ev.severity, "🔄")} Шаг 5/6: PayPal обновил статус диспута`,
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Статус", safeText(d.status, 32)),
        line("Состояние", safeText(d.contest_state, 32)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.resolved":
      return join([
        `${prefix(ev.severity, "🏁")} Шаг 6/6: Диспут закрыт`,
        amountLine(d),
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Итог", safeText(d.status, 32)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.deadline_warning":
      return join([
        `${prefix(ev.severity, "⏰")} Дедлайн ответа по диспуту (${safeText(d.window, 16)})`,
        amountLine(d),
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Состояние", safeText(d.contest_state, 32)),
        line("Ответить до", safeIso(d.response_due_at)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.escalated":
      return join([
        `${prefix(ev.severity, "🚨")} Диспут требует ручной проверки`,
        amountLine(d),
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Причина эскалации", safeText(d.reason, 80)),
        line("Ответить до", safeIso(d.response_due_at)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "dispute.stopped":
      return join([
        `${prefix(ev.severity, "🛑")} Авто-оспаривание остановлено владельцем`,
        line("Ref", shortRef(d.dispute_ref || d.external_dispute_id, 12)),
        line("Доказательства", safeText(d.admin_evidence_path, 120)),
      ]);
    case "subscription.payment_failed":
      return join([
        `${prefix(ev.severity, "⚠️")} Не прошёл платёж по подписке${testTag}`,
        line("Клиент", safeText(d.customer, 60)),
        line("Подписка", shortRef(d.sub_ref)),
        line("Процессор", safeText(d.processor, 20)),
      ]);
    case "subscription.cancelled":
      return join([
        `${prefix(ev.severity, "ℹ️")} Подписка отменена${testTag}`,
        line("Клиент", safeText(d.customer, 60)),
        line("Подписка", shortRef(d.sub_ref)),
        line("Причина", safeText(d.reason, 40)),
      ]);
    case "physical_order.shipped":
      return join([
        `${prefix(ev.severity, "📦")} Физический заказ отправлен`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "physical_order.cancelled":
      return join([
        `${prefix(ev.severity, "ℹ️")} Физический заказ отменён`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "booking.confirmed":
      return join([
        `${prefix(ev.severity, "✅")} Бронь подтверждена`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "booking.cancelled":
      return join([
        `${prefix(ev.severity, "ℹ️")} Бронь отменена`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "customs.accepted":
      return join([
        `${prefix(ev.severity, "👍")} Кастом принят в работу`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "customs.fulfilled":
      return join([
        `${prefix(ev.severity, "✅")} Кастом выполнен`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "customs.cancelled":
      return join([
        `${prefix(ev.severity, "ℹ️")} Кастом отменён`,
        amountLine(d),
        line("Заказ", d.order_id ? `…${shortRef(d.order_id)}` : ""),
      ]);
    case "intake.paused":
      return join([
        `${prefix(ev.severity, "⏸")} Приём заказов поставлен на паузу`,
        line("Раздел", safeText(d.target, 20)),
        line("До", safeIso(d.pause_until)),
        line("Причина", safeText(d.reason, 80)),
      ]);
    case "intake.resumed":
      return join([
        `${prefix(ev.severity, "▶️")} Приём заказов возобновлён`,
        line("Раздел", safeText(d.target, 20)),
      ]);
    case "ai.escalation.opened":
      return join([
        `${prefix(ev.severity, "🚨")} Новая AI-эскалация`,
        line("Id", shortRef(d.escalation_id || d.id, 12)),
        line("Assistant", safeText(d.assistant, 24)),
        line("Тема", safeText(d.topic, 80)),
        line("Вопрос", safeText(d.question, 160)),
      ]);
    case "ai.escalation.hot":
      return join([
        `${prefix(ev.severity, "🔥")} Повтор эскалации ×${safeText(d.occurrences, 6)}`,
        line("Id", shortRef(d.escalation_id || d.id, 12)),
        line("Тема", safeText(d.topic, 80)),
      ]);
    case "ai.escalation.answered":
      return join([
        `${prefix(ev.severity, "✅")} Ответ передан AI`,
        line("Id", shortRef(d.escalation_id || d.id, 12)),
      ]);
    case "ai.escalation.dismissed":
      return join([
        `${prefix(ev.severity, "🗑")} AI-эскалация отклонена`,
        line("Id", shortRef(d.escalation_id || d.id, 12)),
        line("Причина", safeText(d.reason, 80)),
      ]);
    case "ai.rule.published":
      return join([
        `${prefix(ev.severity, "📋")} Правило AI опубликовано`,
        line("Rule", shortRef(d.rule_id || d.id, 12)),
        line("Dry-run", d.dry_run === true || d.dry_run === "true" ? "да" : "нет"),
      ]);
    case "ai.rule.disabled":
      return join([
        `${prefix(ev.severity, "⏸")} Правило AI выключено`,
        line("Rule", shortRef(d.rule_id || d.id, 12)),
      ]);
    case "ai.rule.conflict":
      return join([
        `${prefix(ev.severity, "⚠️")} Конфликт правил — publish заблокирован`,
        line("Detail", safeText(d.message || d.code, 120)),
      ]);
    case "ai.rule.hit_storm":
      return join([
        `${prefix(ev.severity, "⛈")} Rule hit storm`,
        line("Rule", shortRef(d.rule_id || d.id, 12)),
        line("Hits", safeText(d.hits, 12)),
      ]);
    default:
      return `${prefix(ev.severity, "ℹ️")} Событие сайта: ${safeText(ev.type, 60)}`;
  }
}

/** Validates and extracts button specs attached by the site on outbound push events. */
export function extractActionButtons(raw: unknown): ActionButton[] {
  if (!Array.isArray(raw)) return [];
  const out: ActionButton[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const label = safeText(o.label, 48);
    const token = typeof o.token === "string" ? o.token.trim() : "";
    const action = safeText(o.action, 48);
    if (!label || !token.startsWith("oa:")) continue;
    if (Buffer.byteLength(token, "utf8") > 64) continue;
    out.push({ label, token, action });
    if (out.length >= 6) break;
  }
  return out;
}

export function actionButtonStyle(action: string): "success" | "danger" | "primary" | undefined {
  const a = action.trim().toLowerCase();
  if (!a) return undefined;
  if (
    a.includes("cancel") ||
    a.includes("stop") ||
    a.includes("disable") ||
    a.includes("takedown") ||
    a.includes("dismiss") ||
    a.includes("reject")
  ) {
    return "danger";
  }
  if (
    a.includes("confirm") ||
    a.includes("accept") ||
    a.includes("fulfill") ||
    a.includes("approve") ||
    a.includes("resolve") ||
    a.includes("shipped") ||
    a.includes("kyc_verify")
  ) {
    return "success";
  }
  return "primary";
}

/** Builds a grammY inline keyboard from site action buttons (2 buttons per row). */
export function buildActionInlineKeyboard(
  actions: readonly ActionButton[]
): InlineKeyboard | undefined {
  if (!actions.length) return undefined;
  const kb = new InlineKeyboard();
  actions.forEach((btn, idx) => {
    const style = actionButtonStyle(btn.action);
    kb.text(style ? { text: btn.label, style } : btn.label, btn.token);
    if (idx % 2 === 1 && idx < actions.length - 1) kb.row();
  });
  return kb;
}
