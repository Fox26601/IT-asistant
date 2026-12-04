import type {
  IntakeChannelState,
  IntakePauseStatus,
  OwnerDigest,
  OwnerDisputeStatus,
  OwnerHealth,
  OwnerOrderItem,
  OwnerStuckItem,
  OwnerStuckReport,
} from "./ownerApi.js";
import { formatMoney, safeIso, safeText, shortRef } from "./textSafety.js";

const KIND_RU: Record<string, string> = {
  booking: "брони",
  tip: "чаевые",
  customs: "кастомы",
  physical: "физ. заказы",
  subscription: "подписки",
  video: "видео",
  token_pack: "токены",
  live_ticket: "билеты лайв",
  live_donation: "донаты лайв",
  other: "прочее",
};

const ORDER_KIND_RU: Record<string, string> = {
  payment: "платёж",
  booking: "бронь",
  customs: "кастом",
  physical: "физ. заказ",
};

function revenueText(rev: OwnerDigest["paid"]["revenue"]): string {
  if (!rev?.length) return "0";
  return rev.map((r) => formatMoney(r.amount_minor, r.currency)).join(" + ");
}

export function formatDigest(d: OwnerDigest): string {
  const weekly = d.period === "weekly";
  const out: string[] = [weekly ? "📊 Итоги недели" : "☀️ Утренняя сводка (24 ч)"];
  out.push(`Оплат: ${d.paid.count} · ${revenueText(d.paid.revenue)}`);
  if (weekly && d.previous) {
    out.push(`Прошлая неделя: ${d.previous.count} · ${revenueText(d.previous.revenue)}`);
  }
  if (d.by_kind?.length) {
    out.push(
      d.by_kind
        .map((k) => `${KIND_RU[safeText(k.kind, 20)] ?? safeText(k.kind, 20)}: ${k.count}`)
        .join(", ")
    );
  }
  out.push(`Новых подписок: ${d.new_subscriptions}`);
  out.push(`Споры: открыто сейчас ${d.open_disputes}, за период ${d.disputes_opened}`);
  out.push(`Неудачные платежи: ${d.failed_payments}`);
  const stuck = d.stuck.bookings + d.stuck.customs + d.stuck.physical;
  out.push(
    stuck
      ? `Зависшие: брони ${d.stuck.bookings}, кастомы ${d.stuck.customs}, физ. ${d.stuck.physical}`
      : "Зависших заказов нет"
  );
  if (d.dead_letter_jobs > 0) out.push(`⚠️ Упавших фоновых задач: ${d.dead_letter_jobs}`);
  if (d.intake_pause?.bookings?.paused || d.intake_pause?.customs?.paused) {
    out.push("");
    out.push(formatIntakeStatus(d.intake_pause));
  }
  return out.join("\n");
}

function formatChannelPause(label: string, st: IntakeChannelState): string {
  if (!st.paused) return `${label}: активны`;
  const until = safeIso(st.pause_until);
  const reason = safeText(st.reason, 80);
  const parts = [`${label}: ⏸ на паузе`];
  if (until) parts.push(`до ${until}`);
  else parts.push("(вручную)");
  if (reason) parts.push(`— ${reason}`);
  return parts.join(" ");
}

export function formatIntakeStatus(status: IntakePauseStatus): string {
  return [
    "⏸ Приём заказов:",
    formatChannelPause("Брони", status.bookings),
    formatChannelPause("Кастомы", status.customs),
  ].join("\n");
}

export function formatOrders(title: string, items: OwnerOrderItem[]): string {
  if (!items.length) return `${title}\nПусто.`;
  const rows = items.map((it) => {
    const kind = ORDER_KIND_RU[safeText(it.kind, 20)] ?? safeText(it.kind, 20);
    const parts = [
      it.is_test ? "[TEST]" : "",
      kind,
      formatMoney(it.amount_minor, it.currency),
      safeText(it.status, 20),
      safeText(it.customer, 40),
      it.ref ? `…${shortRef(it.ref)}` : "",
    ].filter(Boolean);
    return `• ${parts.join(" · ")}`;
  });
  return [title, ...rows].join("\n");
}

export function stuckItemKey(it: OwnerStuckItem): string {
  return `${safeText(it.kind, 20)}:${safeText(it.id, 80)}`;
}

export function formatStuck(report: OwnerStuckReport, items: OwnerStuckItem[] = report.items): string {
  if (!items.length) return "Зависших заказов нет.";
  const rows = items.map((it) => {
    const kind = ORDER_KIND_RU[safeText(it.kind, 20)] ?? safeText(it.kind, 20);
    const parts = [
      kind,
      `${it.age_hours} ч`,
      formatMoney(it.amount_minor, it.currency),
      safeText(it.customer, 40),
      it.ref ? `…${shortRef(it.ref)}` : "",
    ].filter(Boolean);
    return `• ${parts.join(" · ")}`;
  });
  const c = report.counts;
  return [
    `⏳ Требуют внимания: брони ${c.bookings}, кастомы ${c.customs}, физ. ${c.physical}`,
    ...rows,
  ].join("\n");
}

function age(seconds: number): string {
  if (seconds <= 0) return "0 с";
  if (seconds < 120) return `${seconds} с`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} мин`;
  return `${Math.round(seconds / 3600)} ч`;
}

export function formatHealth(h: OwnerHealth, siteReady: boolean): string {
  const flag = (ok: boolean) => (ok ? "ок" : "проблема");
  const out = [
    "🩺 Статус",
    `Сайт (ready): ${flag(siteReady)}`,
    `БД: ${flag(h.database_ok)}`,
    `Таблица споров: ${flag(h.dispute_table_ready)}`,
    `Очередь задач: ожидает ${h.jobs_pending}, самая старая ${age(h.oldest_pending_job_seconds)}`,
    `Упавших задач за 24 ч: ${h.jobs_failed_24h}`,
    `Зависших вебхуков: ${h.webhooks_stuck}`,
    `Неудачных платежей за 15 мин: ${h.failed_payments_15m}`,
    `Открытых споров: ${h.open_disputes}`,
    `Push владельцу: ${h.owner_push_enabled ? (h.owner_push_configured ? "включён" : "включён, не настроен") : "выключен"}`,
  ];
  if (safeIso(h.last_paid_at)) out.push(`Последняя оплата: ${safeIso(h.last_paid_at)}`);
  return out.join("\n");
}

export type RenderDeployStatus = "started" | "live" | "failed" | "canceled";

export function formatRenderDeploy(status: RenderDeployStatus, serviceId: string, deployId: string): string {
  const svc = shortRef(serviceId, 8);
  const dep = shortRef(deployId, 8);
  const tail = [svc ? `сервис …${svc}` : "", dep ? `деплой …${dep}` : ""].filter(Boolean).join(" · ");
  const head: Record<RenderDeployStatus, string> = {
    started: "🚀 Деплой начался",
    live: "✅ Деплой завершён, сервис live",
    failed: "🚨 P0 Деплой упал",
    canceled: "⚠️ Деплой отменён",
  };
  return tail ? `${head[status]}\n${tail}` : head[status];
}

export function formatDisputeStatus(d: OwnerDisputeStatus): string {
  const out: string[] = [
    `⚖️ Диспут ${safeText(d.external_dispute_id || d.id, 64)}`,
    `Сумма: ${formatMoney(d.amount_minor, d.currency)}`,
    `Процессор: ${safeText(d.processor, 20)} · Тип: ${safeText(d.kind, 24)}`,
    `Статус: ${safeText(d.status, 32)} · Авто-этап: ${safeText(d.contest_state, 32)}`,
  ];
  if (d.auto_contest_stopped) out.push("Авто-оспаривание: 🛑 остановлено владельцем");
  if (d.reason) out.push(`Причина: ${safeText(d.reason, 120)}`);
  if (d.customer) out.push(`Клиент: ${safeText(d.customer, 60)}`);
  if (d.order_id) out.push(`Заказ: …${shortRef(d.order_id)}`);
  if (safeIso(d.response_due_at)) out.push(`Ответить до: ${safeIso(d.response_due_at)}`);
  if (d.submission_idempotency_key) {
    out.push(`Idempotency Key: …${shortRef(d.submission_idempotency_key, 12)}`);
  }
  if (safeIso(d.submitted_at)) out.push(`Отправлено: ${safeIso(d.submitted_at)}`);
  if (d.last_error) out.push(`Ошибка: ${safeText(d.last_error, 140)}`);
  if (d.artifacts?.length) {
    const list = d.artifacts
      .slice(0, 6)
      .map((a) => `${safeText(a.filename, 48)} (${a.blurred ? "размыто" : "открыто"}, ${a.size_bytes} Б)`)
      .join(", ");
    out.push(`Артефакты (${d.artifacts.length}): ${list}`);
  }
  if (d.recent_audit?.length) {
    const steps = d.recent_audit
      .slice(0, 5)
      .map((a) => `${safeText(a.step, 32)} (${safeText(a.actor, 24)})`)
      .join(" → ");
    out.push(`Аудит: ${steps}`);
  }
  if (d.admin_evidence_path) {
    out.push(`Доказательства: ${safeText(d.admin_evidence_path, 140)}`);
  }
  return out.join("\n");
}
