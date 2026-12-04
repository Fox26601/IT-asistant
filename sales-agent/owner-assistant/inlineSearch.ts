import { InlineKeyboard, type Context } from "grammy";
import type { InlineQueryResultArticle } from "grammy/types";
import { config } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { redactSecrets } from "../shared/security/redact.js";
import { orderMailButtonData } from "./mailFlow.js";
import {
  fetchOrders,
  fetchOwnerDispute,
  fetchStuck,
  type OwnerDisputeStatus,
  type OwnerOrderItem,
  type OwnerStuckReport,
} from "./ownerApi.js";
import { isOwnerTelegramId } from "./ownerAuth.js";
import {
  LINK_PREVIEW_OFF,
  escapeHtml,
  formatMoney,
  htmlCode,
  htmlSafe,
  htmlSpoiler,
  shortRef,
} from "./textSafety.js";

export type InlineSearchDeps = {
  assistantEnabled: boolean;
  orders(ownerId: string, q: { kind?: string; status?: string; limit?: number }): Promise<OwnerOrderItem[]>;
  stuck(ownerId: string, limit: number): Promise<OwnerStuckReport>;
  dispute(ownerId: string, disputeId: string): Promise<OwnerDisputeStatus>;
  checkRateLimit?(ownerId: string): Promise<boolean>;
};

export function defaultInlineSearchDeps(): InlineSearchDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    orders: (id, q) => fetchOrders(id, q),
    stuck: (id, limit) => fetchStuck(id, limit),
    dispute: (id, disputeId) => fetchOwnerDispute(id, disputeId),
    checkRateLimit: config.databaseUrl
      ? (id) => checkOwnerRateLimit(`tg_inline:${id}`, 30, 60)
      : undefined,
  };
}

const DISPUTE_ID_LIKE_RE = /^(?:PP-R-|disp_|dp-|[0-9a-f]{8}-[0-9a-f]{4}-)/i;

function matchesQuery(q: string, ...fields: Array<string | undefined>): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return fields.some((f) => (f ?? "").toLowerCase().includes(needle));
}

function formatInlineOrderResult(item: OwnerOrderItem, assistantEnabled: boolean): InlineQueryResultArticle {
  const ref = item.ref || item.id;
  const money = formatMoney(item.amount_minor, item.currency);
  const testPrefix = item.is_test ? "[TEST] " : "";
  const testBadge = item.is_test ? " · <code>TEST</code>" : "";
  const title = `${testPrefix}${item.kind.toUpperCase()} · ${money} · …${shortRef(ref, 8)}`;
  const description = `${testPrefix}${item.status}${item.customer ? ` · ${item.customer}` : ""}`;
  const text = [
    `<b>📦 ${escapeHtml(item.kind)}</b> · <b>${escapeHtml(money)}</b> · <code>${htmlSafe(item.status, 24)}</code>${testBadge}`,
    `<b>Ref:</b> ${htmlCode(ref, 48)}`,
    `<b>Клиент:</b> ${item.customer ? htmlSpoiler(item.customer, 60) : "—"}`,
    item.label ? `<b>Детали:</b> ${htmlSafe(item.label, 120)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const kb = new InlineKeyboard().copyText("📋 Скопировать Ref", ref);
  if (assistantEnabled) {
    const mailData = orderMailButtonData(item.kind, item.id);
    if (mailData) kb.text("✉️ Написать", mailData);
  }

  return {
    type: "article",
    id: `ord:${item.kind}:${item.id}`.slice(0, 64),
    title,
    description,
    input_message_content: {
      message_text: text,
      parse_mode: "HTML",
      link_preview_options: LINK_PREVIEW_OFF,
    },
    reply_markup: kb,
  };
}

function formatInlineDisputeResult(d: OwnerDisputeStatus): InlineQueryResultArticle {
  const dispId = d.external_dispute_id || d.id;
  const money = formatMoney(d.amount_minor, d.currency);
  const testPrefix = d.is_test ? "[TEST] " : "";
  const testBadge = d.is_test ? " · <code>TEST</code>" : "";
  const text = [
    `<b>⚖️ Диспут</b> ${htmlCode(dispId, 48)}${testBadge}`,
    `<b>Сумма:</b> <b>${escapeHtml(money)}</b> · <code>${htmlSafe(d.status, 24)}</code>`,
    `<b>Авто-этап:</b> <code>${htmlSafe(d.contest_state, 24)}</code>`,
    d.customer ? `<b>Клиент:</b> ${htmlSpoiler(d.customer, 60)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    type: "article",
    id: `dsp:${d.id}`.slice(0, 64),
    title: `${testPrefix}⚖️ Диспут ${dispId} · ${money}`,
    description: `${testPrefix}${d.status} · ${d.contest_state}`,
    input_message_content: {
      message_text: text,
      parse_mode: "HTML",
      link_preview_options: LINK_PREVIEW_OFF,
    },
    reply_markup: new InlineKeyboard().copyText("📋 Скопировать ID", dispId),
  };
}

/**
 * Owner-only inline query handler.
 * Non-owners and bots receive an immediate empty personal result with zero site calls.
 */
export async function handleOwnerInlineQuery(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: InlineSearchDeps
): Promise<void> {
  const from = ctx.from;
  if (!from || from.is_bot || !isOwnerTelegramId(from.id, ownerAllowlist)) {
    try {
      await ctx.answerInlineQuery([], { is_personal: true, cache_time: 0 });
    } catch {
      /* ignore */
    }
    return;
  }

  const ownerId = String(from.id);
  if (deps.checkRateLimit) {
    try {
      const allowed = await deps.checkRateLimit(ownerId);
      if (!allowed) {
        await ctx.answerInlineQuery([], { is_personal: true, cache_time: 5 });
        return;
      }
    } catch {
      /* fail open on rate-limit DB hiccup for read-only search */
    }
  }

  const query = (ctx.inlineQuery?.query ?? "").trim().slice(0, 80);
  const results: InlineQueryResultArticle[] = [];

  try {
    const [orders, stuck] = await Promise.all([
      deps.orders(ownerId, { limit: 25 }),
      deps.stuck(ownerId, 15).catch(() => ({
        thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
        counts: { bookings: 0, customs: 0, physical: 0 },
        items: [],
      })),
    ]);

    const seen = new Set<string>();
    for (const it of orders) {
      if (!matchesQuery(query, it.ref, it.id, it.kind, it.status, it.customer, it.label)) continue;
      const key = `${it.kind}:${it.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(formatInlineOrderResult(it, deps.assistantEnabled));
      if (results.length >= 10) break;
    }

    if (results.length < 10) {
      for (const st of stuck.items) {
        const key = `${st.kind}:${st.id}`;
        if (seen.has(key)) continue;
        if (!matchesQuery(query, st.ref, st.id, st.kind, st.customer, st.label)) continue;
        seen.add(key);
        results.push(
          formatInlineOrderResult(
            {
              kind: st.kind,
              id: st.id,
              ref: st.ref,
              status: `stuck ${st.age_hours}h`,
              label: st.label,
              amount_minor: st.amount_minor,
              currency: st.currency,
              customer: st.customer,
              created_at: "",
              updated_at: "",
            },
            deps.assistantEnabled
          )
        );
        if (results.length >= 10) break;
      }
    }

    if (query && DISPUTE_ID_LIKE_RE.test(query)) {
      try {
        const d = await deps.dispute(ownerId, query);
        results.unshift(formatInlineDisputeResult(d));
      } catch {
        /* dispute not found for this query — fine */
      }
    }
  } catch (err) {
    console.warn("[ownerInline] search failed", redactSecrets(err));
  }

  try {
    await ctx.answerInlineQuery(results.slice(0, 12), {
      is_personal: true,
      cache_time: 0,
    });
  } catch (err) {
    console.warn("[ownerInline] answerInlineQuery failed", redactSecrets(err));
  }
}
