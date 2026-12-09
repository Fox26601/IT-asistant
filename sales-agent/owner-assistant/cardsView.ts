import { InlineKeyboard } from "grammy";
import { resolveMiniAppUrl } from "./miniAppAuth.js";
import { actionButtonStyle, extractActionButtons } from "./eventFormat.js";
import { orderMailButtonData } from "./mailFlow.js";
import { takedownCallbackData } from "./moderationFlow.js";
import type {
  CreatorList,
  ModerationQueue,
  OwnerDigest,
  OwnerDisputeStatus,
  OwnerHealth,
  OwnerOrderDetail,
  OwnerOrderItem,
  OwnerStuckReport,
  SupportSummary,
  SupportThreadDetail,
} from "./ownerApi.js";
import {
  escapeHtml,
  formatMoney,
  htmlCode,
  htmlQuote,
  htmlSafe,
  htmlSpoiler,
  safeIso,
  safeText,
  shortRef,
} from "./textSafety.js";

export type CardOutput = {
  text: string;
  replyMarkup: InlineKeyboard;
};

export type OrderKindFilter = "all" | "payment" | "booking" | "customs" | "physical";
export type OrderStatusFilter = "all" | "open" | "paid" | "pending" | "failed";

const KIND_CODE: Record<OrderKindFilter, string> = {
  all: "a",
  payment: "p",
  booking: "b",
  customs: "c",
  physical: "h",
};

const CODE_TO_KIND: Record<string, OrderKindFilter> = {
  a: "all",
  p: "payment",
  b: "booking",
  c: "customs",
  h: "physical",
};

const STATUS_CODE: Record<OrderStatusFilter, string> = {
  all: "a",
  open: "o",
  paid: "p",
  pending: "n",
  failed: "f",
};

const CODE_TO_STATUS: Record<string, OrderStatusFilter> = {
  a: "all",
  o: "open",
  p: "paid",
  n: "pending",
  f: "failed",
};

const ORDER_KIND_RU: Record<string, string> = {
  payment: "платёж",
  booking: "бронь",
  customs: "кастом",
  physical: "физ. заказ",
};

const DIGEST_KIND_RU: Record<string, string> = {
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

export function encodeKindFilter(k: OrderKindFilter): string {
  return KIND_CODE[k];
}

export function decodeKindFilter(code: string): OrderKindFilter | null {
  return CODE_TO_KIND[code] ?? null;
}

export function encodeStatusFilter(s: OrderStatusFilter): string {
  return STATUS_CODE[s];
}

export function decodeStatusFilter(code: string): OrderStatusFilter | null {
  return CODE_TO_STATUS[code] ?? null;
}

function cbFit(data: string): string | null {
  return Buffer.byteLength(data, "utf8") <= 64 ? data : null;
}

function itemKindCode(kind: string): string {
  switch (kind) {
    case "payment":
      return "p";
    case "booking":
      return "b";
    case "customs":
      return "c";
    case "physical":
      return "h";
    default:
      return "";
  }
}

export function decodeItemKindCode(code: string): "payment" | "booking" | "customs" | "physical" | null {
  switch (code) {
    case "p":
      return "payment";
    case "b":
      return "booking";
    case "c":
      return "customs";
    case "h":
      return "physical";
    default:
      return null;
  }
}

function adminLink(base: string | undefined, path: string | undefined, fallback: string): string {
  const p = path && path.startsWith("/") ? path : fallback;
  const host = (base ?? "").replace(/\/+$/, "");
  return host ? `${host}${p}` : p;
}

function maybeWebAppRow(kb: InlineKeyboard, publicBaseUrl: string, label: string, tab?: string): void {
  const url = resolveMiniAppUrl(publicBaseUrl, tab);
  if (!url) return;
  kb.row().webApp({ text: label, style: "primary" }, url);
}

/**
 * Bot deep-links into Hub sections (UX §2.C / HF deep_links.hub_sections).
 * Section ids match DEFAULT_HUB_SECTIONS / HF contract — do not invent.
 */
const CREATOR_HUB_SECTION_LINKS: ReadonlyArray<{ section: string; label: string }> = [
  { section: "profile", label: "Профиль" },
  { section: "booking", label: "Бронь" },
  { section: "customs", label: "Кастомы" },
  { section: "live", label: "Лайв" },
  { section: "wallet", label: "Кошелёк" },
  { section: "earnings", label: "Доход" },
];

function maybeCreatorHubButtons(
  kb: InlineKeyboard,
  publicBaseUrl: string,
  creatorId: string,
  adminDeepLink: string
): void {
  const hubUrl = resolveMiniAppUrl(publicBaseUrl, { tab: "queue", creator: creatorId });
  const hasAdmin = adminDeepLink.startsWith("http");
  if (!hubUrl && !hasAdmin) return;
  kb.row();
  if (hubUrl) kb.webApp({ text: "📂 Карточка", style: "primary" }, hubUrl);
  if (hasAdmin) kb.url("🌐 В админке", adminDeepLink);
  if (!hubUrl) return;
  // Section chips as web_app deep-links (?creator=&section=).
  let placed = 0;
  for (const link of CREATOR_HUB_SECTION_LINKS) {
    const url = resolveMiniAppUrl(publicBaseUrl, {
      tab: "queue",
      creator: creatorId,
      section: link.section,
    });
    if (!url) continue;
    if (placed % 3 === 0) kb.row();
    kb.webApp(link.label, url);
    placed += 1;
  }
}

function addPaginationRow(
  kb: InlineKeyboard,
  prefix: string,
  page: number,
  totalPages: number,
  refreshData: string
): void {
  kb.row();
  if (totalPages > 1) {
    const prev = Math.max(0, page - 1);
    const next = Math.min(totalPages - 1, page + 1);
    kb.text(page > 0 ? "◀️" : "·", page > 0 ? `${prefix}:${prev}` : "ov:noop");
    kb.text(`${page + 1}/${totalPages}`, "ov:noop");
    kb.text(page < totalPages - 1 ? "▶️" : "·", page < totalPages - 1 ? `${prefix}:${next}` : "ov:noop");
  }
  kb.text("🔄", refreshData);
  kb.text("🏠", "ov:home");
}

function formatAgeSec(seconds: number): string {
  if (seconds <= 0) return "0 с";
  if (seconds < 120) return `${seconds} с`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} мин`;
  return `${Math.round(seconds / 3600)} ч`;
}

function revenueHtml(rev: OwnerDigest["paid"]["revenue"]): string {
  if (!rev?.length) return "<code>0</code>";
  return rev.map((r) => `<code>${escapeHtml(formatMoney(r.amount_minor, r.currency))}</code>`).join(" + ");
}

export function buildOwnerHomeView(opts: {
  registered: boolean;
  publicBaseUrl: string;
}): CardOutput {
  const lines = [
    "<b>Панель владельца</b>",
    opts.registered
      ? "Уведомления привязаны к этому чату."
      : "Этот чат ещё не привязан к уведомлениям — отправь /owner.",
    "",
    "Выбери раздел кнопкой ниже, открой Mini App панель или введи запрос через поиск.",
  ];

  const kb = new InlineKeyboard()
    .text({ text: "📦 Заказы", style: "primary" }, "ov:o:a:a:0")
    .text("⏳ Ожидают", "ov:p:0")
    .text("🚨 Зависшие", "ov:k:0")
    .row()
    .text("📊 Сводка", "ov:d:d")
    .text("🛡 Жалобы", "ov:m:0")
    .text("🧑‍🎤 Креаторы", "ov:c:p:0")
    .row()
    .text("💬 Поддержка", "ov:u:0")
    .text("🩺 Статус", "ov:s")
    .text("⏸ Пауза", "ov:pause")
    .row()
    .text({ text: "🤖 Управление AI", style: "primary" }, "ov:ai")
    .row()
    .switchInlineCurrent("🔍 Быстрый поиск заказа", "");

  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Открыть Панель");
  return { text: lines.join("\n"), replyMarkup: kb };
}

/** Submenu for AI escalations + live rules (no slash-command memorization). */
export function buildAiControlView(opts: { publicBaseUrl: string }): CardOutput {
  const kb = new InlineKeyboard()
    .text("🚨 Эскалации", "oe:home")
    .text("📋 Правила", "or:home")
    .row()
    .text("🏠 Назад", "ov:home");
  const panelUrl = resolveMiniAppUrl(opts.publicBaseUrl, { tab: "queue", queue: "ai" });
  const rulesUrl = resolveMiniAppUrl(opts.publicBaseUrl, { tab: "system", section: "rules" });
  if (panelUrl) kb.row().webApp("📱 Очередь AI", panelUrl);
  if (rulesUrl) kb.row().webApp("📱 Правила AI", rulesUrl);
  return {
    text: [
      "<b>🤖 Управление AI</b>",
      "Эскалации: Approve / Edit / Dismiss / Handoff кнопками.",
      "Правила: список, вкл/выкл, добавление — в боте или Mini App.",
    ].join("\n"),
    replyMarkup: kb,
  };
}

export function buildOrdersView(opts: {
  kind: OrderKindFilter;
  status: OrderStatusFilter;
  page: number;
  items: OwnerOrderItem[];
  publicBaseUrl: string;
}): CardOutput {
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(opts.items.length / pageSize));
  const page = Math.max(0, Math.min(opts.page, totalPages - 1));
  const slice = opts.items.slice(page * pageSize, (page + 1) * pageSize);

  const kindLabels: Array<[OrderKindFilter, string]> = [
    ["all", "Все"],
    ["payment", "Оплаты"],
    ["booking", "Брони"],
    ["customs", "Кастом"],
    ["physical", "Физ."],
  ];
  const statusLabels: Array<[OrderStatusFilter, string]> = [
    ["all", "Любой"],
    ["open", "Open"],
    ["paid", "Paid"],
    ["pending", "Pending"],
    ["failed", "Failed"],
  ];

  const titleKind = kindLabels.find(([k]) => k === opts.kind)?.[1] ?? "Все";
  const titleStatus = statusLabels.find(([s]) => s === opts.status)?.[1] ?? "Любой";
  const lines: string[] = [
    `<b>📦 Заказы</b> · ${escapeHtml(titleKind)} · ${escapeHtml(titleStatus)} (${opts.items.length})`,
  ];

  if (!slice.length) {
    lines.push("", "Записей по выбранному фильтру нет.");
  } else {
    lines.push("");
    slice.forEach((it, idx) => {
      const kind = ORDER_KIND_RU[safeText(it.kind, 20)] ?? safeText(it.kind, 20);
      const money = formatMoney(it.amount_minor, it.currency);
      const ref = it.ref ? `…${shortRef(it.ref)}` : `…${shortRef(it.id)}`;
      const cust = it.customer ? htmlSpoiler(it.customer, 48) : "—";
      const testBadge = it.is_test ? " · <code>TEST</code>" : "";
      lines.push(
        `<b>${idx + 1}.</b> ${escapeHtml(kind)} · <b>${escapeHtml(money)}</b> · <code>${escapeHtml(safeText(it.status, 20))}</code>${testBadge}`,
        `   ${htmlCode(ref)} · ${cust}`
      );
    });
  }

  const kb = new InlineKeyboard();
  const sCode = encodeStatusFilter(opts.status);
  const kCode = encodeKindFilter(opts.kind);

  kindLabels.forEach(([k, lbl]) => {
    const data = `ov:o:${encodeKindFilter(k)}:${sCode}:0`;
    kb.text(k === opts.kind ? { text: `• ${lbl}`, style: "primary" } : lbl, data);
  });
  kb.row();
  statusLabels.forEach(([s, lbl]) => {
    const data = `ov:o:${kCode}:${encodeStatusFilter(s)}:0`;
    kb.text(s === opts.status ? { text: `• ${lbl}`, style: "primary" } : lbl, data);
  });

  if (slice.length) {
    const detailBtns: Array<{ text: string; data: string }> = [];
    slice.forEach((it, idx) => {
      const ik = itemKindCode(it.kind);
      if (!ik) return;
      const backTag = `${kCode}${sCode}${page}`;
      const d = cbFit(`ov:od:${ik}:${it.id}:${backTag}`);
      if (d) detailBtns.push({ text: `${idx + 1} · …${shortRef(it.ref || it.id, 4)}`, data: d });
    });
    if (detailBtns.length) {
      kb.row();
      detailBtns.slice(0, 3).forEach((b) => kb.text(b.text, b.data));
      if (detailBtns.length > 3) {
        kb.row();
        detailBtns.slice(3).forEach((b) => kb.text(b.text, b.data));
      }
    }
  }

  addPaginationRow(kb, `ov:o:${kCode}:${sCode}`, page, totalPages, `ov:o:${kCode}:${sCode}:${page}`);
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Все заказы в Панели", "orders");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildOrderDetailView(opts: {
  order: OwnerOrderDetail;
  backCb: string;
  refreshCb: string;
  assistantEnabled: boolean;
  publicBaseUrl: string;
}): CardOutput {
  const o = opts.order;
  const kind = ORDER_KIND_RU[safeText(o.kind, 20)] ?? safeText(o.kind, 20);
  const lines = [
    `<b>📦 Карточка заказа</b> · ${escapeHtml(kind)}${o.is_test ? " · <code>TEST</code>" : ""}`,
    `<b>Ref:</b> ${htmlCode(o.ref || o.id, 48)}`,
    `<b>Сумма:</b> <b>${escapeHtml(formatMoney(o.amount_minor, o.currency))}</b>`,
    `<b>Статус:</b> <code>${escapeHtml(safeText(o.status, 24))}</code>`,
    `<b>Клиент:</b> ${o.customer ? htmlSpoiler(o.customer, 60) : "—"}`,
  ];
  if (o.is_test) lines.push("<b>Режим:</b> <code>TEST (sandbox — не в учёте)</code>");
  if (o.label) lines.push(`<b>Описание:</b> ${htmlSafe(o.label, 120)}`);
  const created = safeIso(o.created_at);
  if (created) lines.push(`<b>Создан:</b> <code>${escapeHtml(created)}</code>`);

  const factsEntries = Object.entries(o.facts ?? {})
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .slice(0, 12)
    .map(([k, v]) => `${htmlSafe(k, 32)}: ${htmlSafe(typeof v === "object" ? JSON.stringify(v) : String(v), 120)}`);
  if (factsEntries.length) {
    lines.push(htmlQuote(factsEntries.join("\n"), true));
  }

  if (o.disputes?.length) {
    const dLines = o.disputes.slice(0, 4).map(
      (d) => `⚖️ ${htmlCode(d.id, 32)} · ${htmlSafe(d.status, 24)} · ${escapeHtml(formatMoney(d.amount_minor, d.currency))}`
    );
    lines.push("", `<b>Диспуты (${o.disputes.length}):</b>`, ...dLines);
  }

  const kb = new InlineKeyboard();
  const copyVal = safeText(o.ref || o.id, 64);
  if (copyVal) kb.copyText("📋 Скопировать Ref", copyVal);
  if (opts.assistantEnabled) {
    const mailData = orderMailButtonData(o.kind, o.id);
    if (mailData) kb.text({ text: "✉️ Написать", style: "primary" }, mailData);
  }
  if (o.disputes?.length) {
    const dspCb = cbFit(`ov:dsp:${o.disputes[0].id}`);
    if (dspCb) kb.row().text({ text: "⚖️ Открыть диспут", style: "danger" }, dspCb);
  }
  kb.row()
    .text("◀️ Назад", opts.backCb)
    .text("🔄", opts.refreshCb)
    .text("🏠", "ov:home");
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Открыть в Панели", "orders");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildPendingView(opts: {
  items: OwnerOrderItem[];
  page: number;
  publicBaseUrl: string;
}): CardOutput {
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(opts.items.length / pageSize));
  const page = Math.max(0, Math.min(opts.page, totalPages - 1));
  const slice = opts.items.slice(page * pageSize, (page + 1) * pageSize);

  const lines = [`<b>⏳ Ждут действия (${opts.items.length})</b>`];
  if (!slice.length) {
    lines.push("", "Ждущих действий заказов нет.");
  } else {
    lines.push("");
    slice.forEach((it, idx) => {
      const kind = ORDER_KIND_RU[safeText(it.kind, 20)] ?? safeText(it.kind, 20);
      const testBadge = it.is_test ? " · <code>TEST</code>" : "";
      lines.push(
        `<b>${idx + 1}.</b> ${escapeHtml(kind)} · <b>${escapeHtml(formatMoney(it.amount_minor, it.currency))}</b> · <code>${escapeHtml(safeText(it.status, 20))}</code>${testBadge}`,
        `   ${htmlCode(`…${shortRef(it.ref || it.id)}`)} · ${it.customer ? htmlSpoiler(it.customer, 48) : "—"}`
      );
    });
  }

  const kb = new InlineKeyboard();
  if (slice.length) {
    slice.forEach((it, idx) => {
      const ik = itemKindCode(it.kind);
      if (!ik) return;
      const d = cbFit(`ov:od:${ik}:${it.id}:p${page}`);
      if (d) kb.text(`${idx + 1} · …${shortRef(it.ref || it.id, 4)}`, d);
      if (idx === 2) kb.row();
    });
  }
  addPaginationRow(kb, "ov:p", page, totalPages, `ov:p:${page}`);
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Открыть в Панели", "orders");
  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildStuckView(opts: {
  report: OwnerStuckReport;
  page: number;
  publicBaseUrl: string;
}): CardOutput {
  const c = opts.report.counts;
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(opts.report.items.length / pageSize));
  const page = Math.max(0, Math.min(opts.page, totalPages - 1));
  const slice = opts.report.items.slice(page * pageSize, (page + 1) * pageSize);

  const lines = [
    `<b>🚨 Зависшие заказы</b> · брони ${c.bookings}, кастомы ${c.customs}, физ. ${c.physical}`,
  ];
  if (!slice.length) {
    lines.push("", "Зависших заказов нет.");
  } else {
    lines.push("");
    slice.forEach((it, idx) => {
      const kind = ORDER_KIND_RU[safeText(it.kind, 20)] ?? safeText(it.kind, 20);
      lines.push(
        `<b>${idx + 1}.</b> ${escapeHtml(kind)} · <b>${it.age_hours} ч</b> · <b>${escapeHtml(formatMoney(it.amount_minor, it.currency))}</b>`,
        `   ${htmlCode(`…${shortRef(it.ref || it.id)}`)} · ${it.customer ? htmlSpoiler(it.customer, 48) : "—"}`
      );
    });
  }

  const kb = new InlineKeyboard();
  if (slice.length) {
    slice.forEach((it, idx) => {
      const ik = itemKindCode(it.kind);
      if (!ik) return;
      const d = cbFit(`ov:od:${ik}:${it.id}:k${page}`);
      if (d) kb.text(`${idx + 1} · …${shortRef(it.ref || it.id, 4)}`, d);
      if (idx === 2) kb.row();
    });
  }
  addPaginationRow(kb, "ov:k", page, totalPages, `ov:k:${page}`);
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Открыть очередь", "queue");
  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildDigestView(opts: {
  digest: OwnerDigest;
  publicBaseUrl: string;
}): CardOutput {
  const d = opts.digest;
  const weekly = d.period === "weekly";
  const lines: string[] = [
    weekly ? "<b>📊 Итоги недели</b>" : "<b>☀️ Сводка за 24 ч</b>",
    `<b>Оплат:</b> ${d.paid.count} · ${revenueHtml(d.paid.revenue)}`,
  ];
  if (weekly && d.previous) {
    lines.push(`<b>Прошлая неделя:</b> ${d.previous.count} · ${revenueHtml(d.previous.revenue)}`);
  }
  if (d.by_kind?.length) {
    const breakdown = d.by_kind
      .map((k) => `${escapeHtml(DIGEST_KIND_RU[safeText(k.kind, 20)] ?? safeText(k.kind, 20))}: <b>${k.count}</b>`)
      .join(" · ");
    lines.push(htmlQuote(breakdown, false));
  }
  lines.push(
    `Новых подписок: <b>${d.new_subscriptions}</b>`,
    `Споры: открыто <b>${d.open_disputes}</b> · за период <b>${d.disputes_opened}</b>`,
    `Неудачные платежи: <b>${d.failed_payments}</b>`,
  );
  const stuck = d.stuck.bookings + d.stuck.customs + d.stuck.physical;
  lines.push(
    stuck
      ? `Зависшие: брони <b>${d.stuck.bookings}</b>, кастомы <b>${d.stuck.customs}</b>, физ. <b>${d.stuck.physical}</b>`
      : "Зависших заказов нет"
  );
  if (d.dead_letter_jobs > 0) {
    lines.push(`⚠️ Упавших фоновых задач: <b>${d.dead_letter_jobs}</b>`);
  }
  if (d.intake_pause?.bookings?.paused || d.intake_pause?.customs?.paused) {
    const p: string[] = [];
    if (d.intake_pause.bookings?.paused) p.push("Брони: ⏸ пауза");
    if (d.intake_pause.customs?.paused) p.push("Кастомы: ⏸ пауза");
    lines.push("", `<i>${p.join(" · ")}</i>`);
  }

  const kb = new InlineKeyboard()
    .text(weekly ? "☀️ 24 ч" : { text: "• 24 ч", style: "primary" }, "ov:d:d")
    .text(weekly ? { text: "• Неделя", style: "primary" } : "📊 Неделя", "ov:d:w")
    .row()
    .text("🚨 Зависшие", "ov:k:0")
    .text("🔄", weekly ? "ov:d:w" : "ov:d:d")
    .text("🏠", "ov:home");
  maybeWebAppRow(kb, opts.publicBaseUrl, "📈 Графики и детали в Панели", "digest");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildStatusView(opts: {
  health: OwnerHealth;
  siteReady: boolean;
  publicBaseUrl: string;
  pinnedNotice?: string;
}): CardOutput {
  const h = opts.health;
  const flag = (ok: boolean) => (ok ? "✅ ок" : "🚨 проблема");
  const lines = [
    "<b>🩺 Статус системы</b>",
    `Сайт (ready): <b>${flag(opts.siteReady)}</b>`,
    `БД: <b>${flag(h.database_ok)}</b> · Таблица споров: <b>${flag(h.dispute_table_ready)}</b>`,
    htmlQuote(
      [
        `Очередь задач: ожидает <b>${h.jobs_pending}</b>, макс. возраст <b>${escapeHtml(formatAgeSec(h.oldest_pending_job_seconds))}</b>`,
        `Упавших задач (24ч): <b>${h.jobs_failed_24h}</b> · Зависших вебхуков: <b>${h.webhooks_stuck}</b>`,
        `Ошибки оплаты (15м): <b>${h.failed_payments_15m}</b> · Открытые споры: <b>${h.open_disputes}</b>`,
      ].join("\n"),
      false
    ),
    `Push владельцу: ${h.owner_push_enabled ? (h.owner_push_configured ? "✅ включён" : "⚠️ не настроен") : "выключен"}`,
  ];
  const paidAt = safeIso(h.last_paid_at);
  if (paidAt) lines.push(`Последняя оплата: <code>${escapeHtml(paidAt)}</code>`);
  if (opts.pinnedNotice) lines.push("", `<i>${escapeHtml(opts.pinnedNotice)}</i>`);

  const kb = new InlineKeyboard()
    .text("🔄 Обновить", "ov:s")
    .text({ text: "📌 Закрепить", style: "primary" }, "ov:pin")
    .row()
    .text("⏸ Пауза приёма", "ov:pause")
    .text("🏠", "ov:home");
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Система в Панели", "system");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildModerationView(opts: {
  queue: ModerationQueue;
  page: number;
  assistantEnabled: boolean;
  adminBaseUrl?: string;
  publicBaseUrl: string;
}): CardOutput {
  const q = opts.queue;
  if (!q.items.length) {
    const kb = new InlineKeyboard().text("🔄", "ov:m:0").text("🏠", "ov:home");
    maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Очередь в Панели", "queue");
    return { text: "Жалоб в очереди нет.", replyMarkup: kb };
  }

  const page = Math.max(0, Math.min(opts.page, q.items.length - 1));
  const item = q.items[page];
  const buttonsOn = opts.assistantEnabled && q.actions_enabled;

  const lines = [
    `<b>🛡 Жалобы в очереди: ${q.pending}</b> (${page + 1}/${q.items.length})`,
    `🚩 Жалоба ${htmlCode(`…${shortRef(item.id)}`)} · v${Number(item.version) || 0}`,
    `<b>Причина:</b> ${htmlSafe(item.reason, 80) || "—"}`,
  ];
  if (item.content_title || item.content_id) {
    const kind = safeText(item.content_kind, 20);
    const state = item.content_published ? "опубликован" : "скрыт";
    const cLabel = htmlSafe(item.content_title, 100) || htmlCode(`…${shortRef(item.content_id)}`);
    lines.push(`<b>Контент:</b> ${cLabel}${kind ? ` (${escapeHtml(kind)}, ${state})` : ` (${state})`}`);
  } else {
    lines.push("<b>Контент:</b> не привязан (снятие недоступно)");
  }
  if (item.creator_slug) lines.push(`<b>Автор:</b> @${htmlSafe(item.creator_slug, 40)}`);
  if (item.reporter) lines.push(`<b>Подал:</b> ${htmlSpoiler(item.reporter, 60)}`);
  if (item.detail) lines.push(htmlQuote(`Текст жалобы (от пользователя): «${htmlSafe(item.detail, 240)}»`, true));
  const at = safeIso(item.created_at);
  if (at) lines.push(`<b>Создана:</b> <code>${escapeHtml(at)}</code>`);
  lines.push(`<b>Админка:</b> ${escapeHtml(adminLink(opts.adminBaseUrl, item.admin_path, "/admin?tab=reports"))}`);

  if (!opts.assistantEnabled) {
    lines.push("", "<i>ℹ️ Управление кнопками выключено (OWNER_ASSISTANT_ENABLED=false).</i>");
  } else if (!q.actions_enabled) {
    lines.push("", "<i>ℹ️ Запись на сайте выключена (OWNER_WRITE_ENABLED=false): только просмотр.</i>");
  }

  const kb = new InlineKeyboard();
  if (buttonsOn) {
    const siteButtons = extractActionButtons(item.buttons);
    siteButtons.forEach((btn) => {
      const style = actionButtonStyle(btn.action);
      kb.text(style ? { text: btn.label, style } : btn.label, btn.token);
    });
    if (item.can_takedown) {
      const td = takedownCallbackData(item.id);
      if (td) {
        if (siteButtons.length) kb.row();
        kb.text({ text: "🗑 Снять контент…", style: "danger" }, td);
      }
    }
    if (siteButtons.length || item.can_takedown) kb.row();
  }
  kb.copyText("📋 ID жалобы", item.id);
  addPaginationRow(kb, "ov:m", page, q.items.length, `ov:m:${page}`);
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Модерация в Панели", "queue");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildCreatorsView(opts: {
  list: CreatorList;
  state: "pending" | "enabled";
  page: number;
  assistantEnabled: boolean;
  adminBaseUrl?: string;
  publicBaseUrl: string;
}): CardOutput {
  const stCode = opts.state === "enabled" ? "e" : "p";
  const kb = new InlineKeyboard()
    .text(opts.state === "pending" ? { text: "• Ждут", style: "primary" } : "Ждут", "ov:c:p:0")
    .text(opts.state === "enabled" ? { text: "• Активные", style: "primary" } : "Активные", "ov:c:e:0");

  if (!opts.list.items.length) {
    kb.row().text("🔄", `ov:c:${stCode}:0`).text("🏠", "ov:home");
    maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Креаторы в Панели", "queue");
    return {
      text: opts.state === "enabled" ? "Активных креаторов нет." : "Креаторов, ждущих активации, нет.",
      replyMarkup: kb,
    };
  }

  const page = Math.max(0, Math.min(opts.page, opts.list.items.length - 1));
  const item = opts.list.items[page];
  const buttonsOn = opts.assistantEnabled && opts.list.actions_enabled;

  let kycLine = "KYC: ❌ нет отметки";
  if (item.kyc_verified) {
    const at = safeIso(item.kyc_verified_at);
    kycLine = `KYC: ✅ подтверждён${at ? ` (${escapeHtml(at)})` : ""}`;
  } else if (item.kyc_under_review) {
    const at = safeIso(item.kyc_under_review_at);
    kycLine = `KYC: 🔎 на проверке${at ? ` (${escapeHtml(at)})` : ""}`;
  }
  const lines = [
    `<b>🧑‍🎤 ${opts.state === "enabled" ? "Активные креаторы" : "Ждут активации"}: ${opts.list.total}</b> (${page + 1}/${opts.list.items.length})`,
    `@${htmlSafe(item.slug, 40)}${item.display_name ? ` · <b>${htmlSafe(item.display_name, 60)}</b>` : ""}`,
    `Статус: <code>${item.enabled ? "активен" : "ждёт активации"}</code> · v${Number(item.version) || 0}`,
    kycLine,
  ];
  if (item.owner) lines.push(`Владелец: ${htmlSpoiler(item.owner, 60)}`);
  const at = safeIso(item.created_at);
  if (at) lines.push(`Создан: <code>${escapeHtml(at)}</code>`);
  if (item.approve_blocked === "kyc_required") {
    lines.push("⛔ Активация недоступна без KYC — используй кнопки ниже (в боте).");
  }
  if (!opts.assistantEnabled) {
    lines.push("", "<i>ℹ️ Управление кнопками выключено (OWNER_ASSISTANT_ENABLED=false).</i>");
  } else if (!opts.list.actions_enabled) {
    lines.push("", "<i>ℹ️ Запись на сайте выключена (OWNER_WRITE_ENABLED=false): только просмотр.</i>");
  }

  if (buttonsOn) {
    const btns = extractActionButtons(item.buttons);
    if (btns.length) {
      kb.row();
      btns.forEach((btn, idx) => {
        const style = actionButtonStyle(btn.action);
        kb.text(style ? { text: btn.label, style } : btn.label, btn.token);
        if (idx % 2 === 1 && idx < btns.length - 1) kb.row();
      });
    }
  }
  const deep = adminLink(opts.adminBaseUrl, item.admin_path, "/admin?tab=creators");
  maybeCreatorHubButtons(kb, opts.publicBaseUrl, item.id, deep);
  kb.row().copyText("📋 ID креатора", item.id);
  addPaginationRow(kb, `ov:c:${stCode}`, page, opts.list.items.length, `ov:c:${stCode}:${page}`);
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Креаторы в Панели", "queue");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildSupportView(opts: {
  summary: SupportSummary;
  page: number;
  selectedThread?: SupportThreadDetail;
  publicBaseUrl: string;
}): CardOutput {
  const s = opts.summary;
  const pageSize = 5;
  const totalPages = Math.max(1, Math.ceil(s.threads.length / pageSize));
  const page = Math.max(0, Math.min(opts.page, totalPages - 1));
  const slice = s.threads.slice(page * pageSize, (page + 1) * pageSize);

  const lines = [
    `<b>💬 Поддержка</b> · ждут ответа <b>${s.threads_awaiting}</b> · stash ${s.stash_open} · эскал. ${s.escalations_open} · голос ${s.voice_tickets_open}`,
  ];
  if (!slice.length) {
    lines.push("", "Открытых обращений нет.");
  } else {
    lines.push("");
    for (const t of slice) {
      const tag = t.awaiting_hours >= 2 ? "🔴" : "💬";
      const ref = shortRef(t.thread_id, 8);
      const cust = t.customer ? htmlSpoiler(t.customer, 32) : "—";
      lines.push(
        `${tag} ${htmlCode(`#${ref}`)} · ${cust} · ${t.awaiting_hours}ч`,
        `   <i>«${htmlSafe(t.preview, 100)}»</i>`
      );
    }
  }

  if (opts.selectedThread) {
    const th = opts.selectedThread;
    const msgLines = th.messages.slice(-6).map((m) => {
      const who = m.role === "support" ? "Ты" : m.role === "customer" ? "Клиент" : m.role;
      return `<b>${escapeHtml(who)}:</b> ${htmlSafe(m.body, 180)}`;
    });
    lines.push(
      "",
      `<b>Переписка #${escapeHtml(shortRef(th.thread_id, 8))}</b> (${th.customer ? htmlSpoiler(th.customer, 32) : "—"}):`,
      htmlQuote(msgLines.join("\n") || "Сообщений пока нет.", true)
    );
  }

  const kb = new InlineKeyboard();
  for (const t of slice) {
    if (!/^[0-9a-f-]{36}$/i.test(t.thread_id)) continue;
    const ref = shortRef(t.thread_id, 8);
    kb.row()
      .text(`👁 #${ref}`, `ov:ut:${t.thread_id}`)
      .text({ text: `✍️ Ответ #${ref}`, style: "primary" }, `os:d:${t.thread_id}`);
  }
  if (opts.selectedThread) {
    kb.row().copyText("📋 Thread ID", opts.selectedThread.thread_id);
  }
  addPaginationRow(kb, "ov:u", page, totalPages, `ov:u:${page}`);
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Поддержка в Панели", "support");

  return { text: lines.join("\n"), replyMarkup: kb };
}

export function buildDisputeView(opts: {
  dispute: OwnerDisputeStatus;
  assistantEnabled: boolean;
  stopButtons: ReturnType<typeof extractActionButtons>;
  publicBaseUrl: string;
}): CardOutput {
  const d = opts.dispute;
  const dispCode = safeText(d.external_dispute_id || d.id, 64);
  const lines = [
    `<b>⚖️ Диспут</b> ${htmlCode(dispCode, 64)}${d.is_test ? " · <code>TEST</code>" : ""}`,
    `<b>Сумма:</b> <b>${escapeHtml(formatMoney(d.amount_minor, d.currency))}</b>`,
    `<b>Процессор:</b> ${htmlSafe(d.processor, 20)} · <b>Тип:</b> ${htmlSafe(d.kind, 24)}`,
    `<b>Статус:</b> <code>${htmlSafe(d.status, 32)}</code> · <b>Авто-этап:</b> <code>${htmlSafe(d.contest_state, 32)}</code>`,
  ];
  if (d.auto_contest_stopped) lines.push("Авто-оспаривание: 🛑 остановлено владельцем");
  if (d.reason) lines.push(`<b>Причина:</b> ${htmlSafe(d.reason, 120)}`);
  if (d.customer) lines.push(`<b>Клиент:</b> ${htmlSpoiler(d.customer, 60)}`);
  if (d.order_id) lines.push(`<b>Заказ:</b> ${htmlCode(`…${shortRef(d.order_id)}`)}`);
  if (safeIso(d.response_due_at)) lines.push(`<b>Ответить до:</b> <code>${escapeHtml(safeIso(d.response_due_at))}</code>`);
  if (d.submission_idempotency_key) {
    lines.push(`<b>Idempotency:</b> ${htmlCode(`…${shortRef(d.submission_idempotency_key, 12)}`)}`);
  }
  if (safeIso(d.submitted_at)) lines.push(`<b>Отправлено:</b> <code>${escapeHtml(safeIso(d.submitted_at))}</code>`);
  if (d.last_error) lines.push(`<b>Ошибка:</b> ${htmlSafe(d.last_error, 140)}`);

  const details: string[] = [];
  if (d.artifacts?.length) {
    const list = d.artifacts
      .slice(0, 6)
      .map((a) => `${htmlSafe(a.filename, 48)} (${a.blurred ? "размыто" : "открыто"}, ${a.size_bytes} Б)`)
      .join(", ");
    details.push(`Артефакты (${d.artifacts.length}): ${list}`);
  }
  if (d.recent_audit?.length) {
    const steps = d.recent_audit
      .slice(0, 5)
      .map((a) => `${htmlSafe(a.step, 32)} (${htmlSafe(a.actor, 24)})`)
      .join(" → ");
    details.push(`Аудит: ${steps}`);
  }
  if (d.admin_evidence_path) {
    details.push(`Доказательства: ${htmlSafe(d.admin_evidence_path, 140)}`);
  }
  if (details.length) {
    lines.push(htmlQuote(details.join("\n"), true));
  }

  const kb = new InlineKeyboard();
  if (opts.stopButtons.length) {
    opts.stopButtons.forEach((b) => {
      kb.text({ text: b.label, style: "danger" }, b.token);
    });
    kb.row();
  }
  if (dispCode) kb.copyText("📋 Скопировать ID", dispCode);
  const refreshCb = cbFit(`ov:dsp:${d.id}`);
  if (refreshCb) kb.text("🔄 Обновить", refreshCb);
  kb.text("🏠", "ov:home");
  maybeWebAppRow(kb, opts.publicBaseUrl, "🚀 Диспут в Панели", "queue");

  return { text: lines.join("\n"), replyMarkup: kb };
}
