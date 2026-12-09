import { InlineKeyboard } from "grammy";
import {
  escShortId,
  isMoneyOrLegalTopic,
  type AiEscalation,
  type AiAuditEntry,
} from "./aiOwnerApi.js";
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
import { resolveMiniAppUrl } from "./miniAppAuth.js";

export type EscalationFilter = "open" | "mine" | "snoozed" | "waiting_ai" | "all";
export type EscalationSort = "newest" | "oldest" | "hot" | "sla";

export type EscalationCardOpts = {
  items: AiEscalation[];
  page: number;
  filter: EscalationFilter;
  sort: EscalationSort;
  ownerId: string;
  /** Pre-bound callback data builders: action → callback_data */
  bind: (payload: Record<string, unknown>) => Promise<string>;
  publicBaseUrl?: string;
  moreOpen?: boolean;
};

const FILTER_LABEL: Record<EscalationFilter, string> = {
  open: "Open",
  mine: "Mine",
  snoozed: "Snoozed",
  waiting_ai: "Waiting AI",
  all: "All",
};

function priorityBadge(esc: AiEscalation): string {
  const parts: string[] = [];
  if (esc.priority === 0 || isMoneyOrLegalTopic(esc)) parts.push("P0");
  else if (esc.priority >= 2) parts.push("P2");
  else parts.push("P1");
  if (esc.occurrences >= 3) parts.push("🔥");
  if (esc.human_active) parts.push("👤");
  if (esc.snooze_until && Date.parse(esc.snooze_until) > Date.now()) parts.push("⏱");
  if (esc.status === "answered") parts.push("✅");
  if (esc.awaiting_redraft) parts.push("♻️");
  return parts.join(" · ");
}

function slaLine(esc: AiEscalation): string {
  const seen = Date.parse(esc.last_seen_at);
  if (!Number.isFinite(seen)) return "SLA: —";
  const ageMin = Math.max(0, Math.round((Date.now() - seen) / 60_000));
  const limit = isMoneyOrLegalTopic(esc) ? 30 : 120;
  const left = Math.max(0, limit - ageMin);
  const hot = esc.occurrences >= 3 ? " · Hot: да" : " · Hot: нет";
  if (ageMin >= limit) return `⏰ SLA просрочен (${ageMin}м)${hot}`;
  return `SLA: ${left}м${hot}`;
}

function assistantLabel(esc: AiEscalation): string {
  return safeText(esc.assistant || "ai", 24) || "ai";
}

export function filterEscalations(
  items: AiEscalation[],
  filter: EscalationFilter,
  ownerId: string
): AiEscalation[] {
  const now = Date.now();
  switch (filter) {
    case "open":
      return items.filter(
        (e) =>
          e.status === "open" &&
          !(e.snooze_until && Date.parse(e.snooze_until) > now)
      );
    case "mine":
      return items.filter((e) => e.human_active || e.status === "open");
    case "snoozed":
      return items.filter((e) => e.snooze_until && Date.parse(e.snooze_until) > now);
    case "waiting_ai":
      return items.filter((e) => e.awaiting_redraft || e.status === "awaiting_redraft");
    default:
      return items;
  }
}

export function sortEscalations(items: AiEscalation[], sort: EscalationSort): AiEscalation[] {
  const copy = [...items];
  switch (sort) {
    case "oldest":
      return copy.sort((a, b) => Date.parse(a.last_seen_at) - Date.parse(b.last_seen_at));
    case "hot":
      return copy.sort((a, b) => b.occurrences - a.occurrences || Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at));
    case "sla":
      return copy.sort((a, b) => Date.parse(a.last_seen_at) - Date.parse(b.last_seen_at));
    default:
      return copy.sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at));
  }
}

export function formatEscalationBody(esc: AiEscalation): string {
  const lines: string[] = [
    `<b>🚨 AI Escalation</b> · ${htmlSafe(priorityBadge(esc), 40)}`,
    `${htmlCode(escShortId(esc.id), 20)} · ${htmlSafe(assistantLabel(esc), 24)} · ${htmlSafe(esc.status, 20)} · ×${Number(esc.occurrences) || 1}`,
  ];
  if (esc.kind && esc.kind !== "normal") {
    lines.push(`Kind: ${htmlSafe(esc.kind, 20)}`);
  }
  lines.push(`Тема: ${htmlSafe(esc.topic || "—", 120)}`);
  lines.push("Вопрос:");
  lines.push(htmlQuote(escapeHtml(safeText(esc.question, 600)), true));

  if (isMoneyOrLegalTopic(esc)) {
    lines.push("⚠️ Тема денег/возврата: возвраты не делаем");
  }

  if (esc.proposed_answer) {
    lines.push("", "Черновик AI:");
    lines.push(htmlQuote(escapeHtml(safeText(esc.proposed_answer, 900)), true));
  } else {
    lines.push("", "<i>Черновик AI пуст</i>");
  }

  lines.push("", slaLine(esc));

  const ctxLines = formatContextBlock(esc);
  if (ctxLines) lines.push("", ctxLines);

  return lines.join("\n");
}

function formatContextBlock(esc: AiEscalation): string {
  const hasAny =
    esc.order_id ||
    esc.order_ref ||
    esc.creator_slug ||
    esc.dispute_id ||
    esc.support_thread_id ||
    esc.session_id ||
    esc.customer_masked;
  if (!hasAny) {
    // TODO(HF): order/dispute/session refs not in PR #111 detail DTO yet.
    if (esc.context_excerpt) {
      return ["📦 Контекст", htmlQuote(escapeHtml(safeText(esc.context_excerpt, 400)), true)].join(
        "\n"
      );
    }
    return "📦 Контекст\nконтекст не найден";
  }
  const lines = ["📦 Контекст"];
  if (esc.order_kind || esc.order_ref || esc.order_id) {
    const ref = esc.order_ref || (esc.order_id ? `#${shortRef(esc.order_id)}` : "");
    const pay = esc.payment_status ? ` · ${safeText(esc.payment_status, 20)}` : "";
    const amt =
      esc.amount_minor != null
        ? ` · ${formatMoney(esc.amount_minor, esc.currency || "USD")}`
        : "";
    lines.push(`Заказ: ${safeText(esc.order_kind || "order", 20)} ${safeText(ref, 40)}${pay}${amt}`);
  }
  if (esc.customer_masked) lines.push(`Клиент: ${htmlSpoiler(esc.customer_masked, 60)}`);
  if (esc.creator_slug) lines.push(`Креатор: @${htmlSafe(esc.creator_slug, 40)}`);
  if (esc.dispute_id) {
    lines.push(
      `Диспут: ${htmlCode(shortRef(esc.dispute_id), 12)}${esc.dispute_state ? ` · ${htmlSafe(esc.dispute_state, 24)}` : ""}`
    );
  } else {
    lines.push("Диспут: нет");
  }
  if (esc.support_thread_id) {
    lines.push(`Тред support: # ${htmlCode(shortRef(esc.support_thread_id), 12)}`);
  }
  if (esc.session_id) lines.push(`Сессия: ${htmlCode(shortRef(esc.session_id), 12)}`);
  return lines.join("\n");
}

export async function buildEscalationCard(
  opts: EscalationCardOpts
): Promise<{ text: string; replyMarkup: InlineKeyboard }> {
  const filtered = sortEscalations(
    filterEscalations(opts.items, opts.filter, opts.ownerId),
    opts.sort
  );
  if (!filtered.length) {
    const kb = new InlineKeyboard()
      .text("🔄", await opts.bind({ a: "list", f: opts.filter, s: opts.sort, p: 0 }))
      .text("🏠", "ov:home");
    return {
      text: ["<b>🚨 Эскалации AI</b>", "", "Очередь пуста — AI справляется"].join("\n"),
      replyMarkup: kb,
    };
  }

  const page = Math.max(0, Math.min(opts.page, filtered.length - 1));
  const esc = filtered[page];
  const lines = [formatEscalationBody(esc)];
  if (filtered.length > 1) {
    lines.push("", `<i>${page + 1}/${filtered.length}</i>`);
  }

  const kb = new InlineKeyboard();
  if (opts.moreOpen) {
    const redraft = await opts.bind({ a: "redraft", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    const promote = await opts.bind({ a: "promote", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    const tpl = await opts.bind({ a: "tpl", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    const mute = await opts.bind({ a: "mute_menu", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    const test = await opts.bind({ a: "test_rules", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    const audit = await opts.bind({ a: "audit", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    const back = await opts.bind({ a: "view", id: esc.id, f: opts.filter, s: opts.sort, p: page });
    kb.text("♻️ Перечерновить", redraft)
      .text("📌 В правило", promote)
      .row()
      .text("📎 Шаблон", tpl)
      .text("🔔 Mute тему", mute)
      .row()
      .text("🧪 Test rules", test)
      .text("📜 Аудит", audit)
      .row()
      .text("🔗 Копировать ID", await opts.bind({ a: "copy", id: esc.id }))
      .text("⬅️ Назад", back);
  } else {
    if (esc.proposed_answer) {
      kb.text(
        { text: "✅ Отправить", style: "success" },
        await opts.bind({ a: "approve", id: esc.id, f: opts.filter, s: opts.sort, p: page })
      );
    }
    kb.text(
      { text: "✏️ Править", style: "primary" },
      await opts.bind({ a: "edit", id: esc.id, f: opts.filter, s: opts.sort, p: page })
    );
    kb.text(
      esc.human_active ? "🤖 Вернуть AI" : "👤 Забрать",
      await opts.bind({
        a: esc.human_active ? "handoff_ai" : "handoff_human",
        id: esc.id,
        f: opts.filter,
        s: opts.sort,
        p: page,
      })
    );
    kb.row()
      .text(
        { text: "🗑 Отклонить", style: "danger" },
        await opts.bind({ a: "dismiss_menu", id: esc.id, f: opts.filter, s: opts.sort, p: page })
      )
      .text(
        "⏱ Snooze",
        await opts.bind({ a: "snooze_menu", id: esc.id, f: opts.filter, s: opts.sort, p: page })
      )
      .text(
        "⋯ Ещё",
        await opts.bind({ a: "more", id: esc.id, f: opts.filter, s: opts.sort, p: page })
      );

    // Context deep-links when present
    const deep: string[] = [];
    if (esc.order_id && esc.order_kind) {
      deep.push("order");
    }
    if (esc.support_thread_id) deep.push("thread");
    if (esc.dispute_id) deep.push("dispute");
    if (esc.session_id) deep.push("session");
    if (deep.length) {
      kb.row();
      if (esc.order_id && esc.order_kind) {
        kb.text(
          "📂 Заказ",
          await opts.bind({ a: "open_order", id: esc.id, ok: esc.order_kind, oid: esc.order_id })
        );
      }
      if (esc.support_thread_id) {
        kb.text(
          "💬 Тред",
          await opts.bind({ a: "open_thread", id: esc.id, tid: esc.support_thread_id })
        );
      }
      if (esc.dispute_id) {
        kb.text(
          "⚖️ Диспут",
          await opts.bind({ a: "open_dispute", id: esc.id, did: esc.dispute_id })
        );
      }
      if (esc.session_id) {
        kb.text(
          "🔎 Сессия",
          await opts.bind({ a: "open_session", id: esc.id, sid: esc.session_id })
        );
      }
    }

    kb.row();
    const prev = Math.max(0, page - 1);
    const next = Math.min(filtered.length - 1, page + 1);
    kb.text(
      page > 0 ? "◀" : "·",
      page > 0
        ? await opts.bind({ a: "page", f: opts.filter, s: opts.sort, p: prev })
        : "oe:noop"
    );
    kb.text(`${page + 1}/${filtered.length}`, "oe:noop");
    kb.text(
      page < filtered.length - 1 ? "▶" : "·",
      page < filtered.length - 1
        ? await opts.bind({ a: "page", f: opts.filter, s: opts.sort, p: next })
        : "oe:noop"
    );
    kb.text("🔄", await opts.bind({ a: "page", f: opts.filter, s: opts.sort, p: page }));
    if (opts.publicBaseUrl) {
      const url = resolveMiniAppUrl(opts.publicBaseUrl, { tab: "queue", queue: "ai" });
      if (url) kb.row().webApp("📱 Панель", url);
    }
  }

  // Filter row on main card
  if (!opts.moreOpen) {
    kb.row();
    for (const f of ["open", "snoozed", "all"] as EscalationFilter[]) {
      const label = opts.filter === f ? `• ${FILTER_LABEL[f]}` : FILTER_LABEL[f];
      kb.text(label, await opts.bind({ a: "page", f, s: opts.sort, p: 0 }));
    }
  }

  return { text: lines.join("\n"), replyMarkup: kb };
}

/** Compact Approve / Dismiss / Handoff / Open for push notifications. */
export async function buildEscalationNotifyKeyboard(
  bind: (payload: Record<string, unknown>) => Promise<string>,
  escId: string,
  opts: { publicBaseUrl?: string } = {}
): Promise<InlineKeyboard> {
  const kb = new InlineKeyboard()
    .text(
      { text: "✅ Approve", style: "success" },
      await bind({ a: "approve", id: escId, f: "open", s: "newest", p: 0 })
    )
    .text(
      { text: "🗑 Dismiss", style: "danger" },
      await bind({ a: "dismiss_menu", id: escId, f: "open", s: "newest", p: 0 })
    )
    .row()
    .text("👤 Handoff", await bind({ a: "handoff_human", id: escId, f: "open", s: "newest", p: 0 }))
    .text("🔎 Открыть", await bind({ a: "view", id: escId, f: "open", s: "newest", p: 0 }));
  if (opts.publicBaseUrl) {
    const url = resolveMiniAppUrl(opts.publicBaseUrl, { tab: "queue", queue: "ai" });
    if (url) kb.row().webApp("📱 Панель AI", url);
  }
  return kb;
}

export function formatDismissReasonsKeyboard(
  bind: (payload: Record<string, unknown>) => Promise<string>,
  escId: string,
  filter: EscalationFilter,
  sort: EscalationSort,
  page: number
): Promise<InlineKeyboard> {
  return (async () => {
    const kb = new InlineKeyboard();
    const reasons: Array<[string, string]> = [
      ["already_in_rules", "Уже в правилах"],
      ["irrelevant", "Нерелевантно"],
      ["spam", "Спам"],
      ["need_human", "Нужен человек"],
      ["other", "Другое…"],
    ];
    for (const [code, label] of reasons) {
      kb.text(
        label,
        await bind({ a: "dismiss", id: escId, reason: code, f: filter, s: sort, p: page })
      ).row();
    }
    kb.text(
      "⬅️ Назад",
      await bind({ a: "view", id: escId, f: filter, s: sort, p: page })
    );
    return kb;
  })();
}

export function formatSnoozeKeyboard(
  bind: (payload: Record<string, unknown>) => Promise<string>,
  escId: string,
  filter: EscalationFilter,
  sort: EscalationSort,
  page: number
): Promise<InlineKeyboard> {
  return (async () => {
    const kb = new InlineKeyboard();
    const presets: Array<[number | "morning", string]> = [
      [60, "1ч"],
      [240, "4ч"],
      ["morning", "До утра"],
      [1440, "24ч"],
    ];
    for (const [mins, label] of presets) {
      kb.text(
        label,
        await bind({
          a: "snooze",
          id: escId,
          mins,
          f: filter,
          s: sort,
          p: page,
        })
      );
    }
    kb.row().text(
      "⬅️ Назад",
      await bind({ a: "view", id: escId, f: filter, s: sort, p: page })
    );
    return kb;
  })();
}

export function formatAuditBlock(entries: AiAuditEntry[], escId: string): string {
  const lines = [`📜 Аудит ${htmlCode(escShortId(escId), 16)}`];
  const slice = entries.slice(0, 12);
  if (!slice.length) {
    lines.push("• записей пока нет");
    return lines.join("\n");
  }
  const body = slice
    .map((e) => {
      const t = safeIso(e.happened_at);
      const hhmm = t ? t.slice(11, 16) : "??:??";
      return `• ${hhmm} ${safeText(e.action_name, 40)}${e.kind ? ` (${safeText(e.kind, 16)})` : ""}`;
    })
    .join("\n");
  lines.push(htmlQuote(escapeHtml(body), true));
  return lines.join("\n");
}

export function minutesUntilMorningJerusalem(now = new Date()): number {
  // Asia/Jerusalem — compute next 09:00 local.
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(now).filter((p) => p.type !== "literal").map((p) => [p.type, p.value])
  );
  const y = Number(parts.year);
  const m = Number(parts.month);
  const d = Number(parts.day);
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  let targetDay = d;
  if (hour > 9 || (hour === 9 && minute >= 0)) {
    // if already past 09:00, next morning
    if (hour > 9 || (hour === 9 && minute > 0)) targetDay = d + 1;
  }
  // Approximate: minutes until 09:00
  const nowMin = hour * 60 + minute;
  const targetMin = 9 * 60;
  let delta = targetMin - nowMin;
  if (delta <= 0) delta += 24 * 60;
  void y;
  void m;
  void targetDay;
  return delta;
}
