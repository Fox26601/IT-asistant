import { InlineKeyboard } from "grammy";
import type { ActionButton } from "./ownerApi.js";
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
  switch (ev.type) {
    case "payment.paid": {
      const kind = KIND_RU[safeText(d.kind, 20)] ?? KIND_RU.other;
      return join([
        `${prefix(ev.severity, "💰")} Оплата: ${kind}`,
        amountLine(d),
        line("Процессор", safeText(d.processor, 20)),
        line("Клиент", safeText(d.customer, 60)),
        line("Платёж", shortRef(d.payment_ref)),
        line("Заказ", d.order_id ? `${safeText(d.order_kind, 20)} …${shortRef(d.order_id)}` : ""),
      ]);
    }
    case "payment.dispute": {
      const title = DISPUTE_KIND_RU[safeText(d.dispute_kind, 20)] ?? "Спор по платежу";
      return join([
        `${prefix(ev.severity, "⚠️")} ${title}`,
        amountLine(d),
        line("Статус", safeText(d.status, 30)),
        line("Причина", safeText(d.reason, 80)),
        line("Клиент", safeText(d.customer, 60)),
        line("Процессор", safeText(d.processor, 20)),
        line("Ref", shortRef(d.dispute_ref, 10)),
        line("Ответить до", safeIso(d.response_due_at)),
      ]);
    }
    case "subscription.payment_failed":
      return join([
        `${prefix(ev.severity, "⚠️")} Не прошёл платёж по подписке`,
        line("Клиент", safeText(d.customer, 60)),
        line("Подписка", shortRef(d.sub_ref)),
        line("Процессор", safeText(d.processor, 20)),
      ]);
    case "subscription.cancelled":
      return join([
        `${prefix(ev.severity, "ℹ️")} Подписка отменена`,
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

/** Builds a grammY inline keyboard from site action buttons (2 buttons per row). */
export function buildActionInlineKeyboard(
  actions: readonly ActionButton[]
): InlineKeyboard | undefined {
  if (!actions.length) return undefined;
  const kb = new InlineKeyboard();
  actions.forEach((btn, idx) => {
    kb.text(btn.label, btn.token);
    if (idx % 2 === 1 && idx < actions.length - 1) kb.row();
  });
  return kb;
}
