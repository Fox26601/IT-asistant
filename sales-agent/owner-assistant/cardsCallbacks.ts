import type { Context, InlineKeyboard } from "grammy";
import { config } from "../config/env.js";
import { resolveOwnerChatId } from "../messaging/ownerChat.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { redactSecrets } from "../shared/security/redact.js";
import { EMPTY_KEYBOARD, safeAnswerCallback } from "./actionCallbacks.js";
import {
  buildCreatorsView,
  buildDigestView,
  buildDisputeView,
  buildModerationView,
  buildOrderDetailView,
  buildOrdersView,
  buildAiControlView,
  buildOwnerHomeView,
  buildPendingView,
  buildStatusView,
  buildStuckView,
  buildSupportView,
  decodeItemKindCode,
  decodeKindFilter,
  decodeStatusFilter,
  type CardOutput,
} from "./cardsView.js";
import { formatIntakeStatus } from "./digestFormat.js";
import { extractActionButtons } from "./eventFormat.js";
import {
  fetchDigest,
  fetchHealth,
  fetchOrderDetail,
  fetchOrders,
  fetchOwnerDispute,
  fetchOwnerIntake,
  fetchPendingCreators,
  fetchModerationQueue,
  fetchStuck,
  fetchSupportSummary,
  fetchSupportThread,
  issueOwnerAction,
  ownerApiErrorText,
  probeSiteReady,
  type ActionButton,
  type CreatorList,
  type IntakePauseStatus,
  type ModerationQueue,
  type OwnerDigest,
  type OwnerDisputeStatus,
  type OwnerHealth,
  type OwnerOrderDetail,
  type OwnerOrderItem,
  type OwnerStuckReport,
  type SupportSummary,
  type SupportThreadDetail,
} from "./ownerApi.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import { buildPauseMenuKeyboard } from "./pauseCommand.js";
import { LINK_PREVIEW_OFF } from "./textSafety.js";

export type OwnerCardsDeps = {
  publicBaseUrl: string;
  adminBaseUrl?: string;
  assistantEnabled: boolean;
  isChatRegistered(chatId: string): Promise<boolean>;
  orders(ownerId: string, q: { kind?: string; status?: string; limit?: number }): Promise<OwnerOrderItem[]>;
  orderDetail(ownerId: string, kind: string, id: string): Promise<OwnerOrderDetail>;
  stuck(ownerId: string, limit: number): Promise<OwnerStuckReport>;
  digest(ownerId: string, period: "daily" | "weekly"): Promise<OwnerDigest>;
  health(ownerId: string): Promise<OwnerHealth>;
  siteReady(): Promise<boolean>;
  intake(ownerId: string): Promise<IntakePauseStatus>;
  queue(ownerId: string, limit: number): Promise<ModerationQueue>;
  creators(ownerId: string, state: "pending" | "enabled", limit: number): Promise<CreatorList>;
  supportSummary(ownerId: string): Promise<SupportSummary>;
  supportThread(ownerId: string, threadId: string): Promise<SupportThreadDetail>;
  dispute(ownerId: string, disputeId: string): Promise<OwnerDisputeStatus>;
  disputeStopButtons?(ownerId: string, d: OwnerDisputeStatus): Promise<ActionButton[]>;
  checkRateLimit?(ownerId: string): Promise<boolean>;
};

export function defaultOwnerCardsDeps(): OwnerCardsDeps {
  return {
    publicBaseUrl: config.publicBaseUrl,
    adminBaseUrl: config.siteBaseUrl,
    assistantEnabled: config.ownerAssistantEnabled,
    isChatRegistered: async (chatId) => (await resolveOwnerChatId()) === chatId,
    orders: (id, q) => fetchOrders(id, q),
    orderDetail: (id, kind, orderId) => fetchOrderDetail(id, kind, orderId),
    stuck: (id, limit) => fetchStuck(id, limit),
    digest: (id, period) => fetchDigest(id, period),
    health: (id) => fetchHealth(id),
    siteReady: () => probeSiteReady(),
    intake: (id) => fetchOwnerIntake(id),
    queue: (id, limit) => fetchModerationQueue(id, limit),
    creators: (id, state, limit) => fetchPendingCreators(id, state, limit),
    supportSummary: (id) => fetchSupportSummary(id),
    supportThread: (id, threadId) => fetchSupportThread(id, threadId),
    dispute: (id, disputeId) => fetchOwnerDispute(id, disputeId),
    disputeStopButtons: async (ownerId, d) => {
      const buttons = extractActionButtons(d.stop_button ? [d.stop_button] : []);
      if (!buttons.length && d.can_stop && config.ownerAssistantEnabled) {
        const issued = await issueOwnerAction(ownerId, {
          action: "dispute.stop_auto",
          object_type: "payment_dispute",
          object_id: d.id,
        });
        if (issued.token) {
          buttons.push({
            label: "🛑 Стоп авто-оспаривание",
            token: issued.token,
            action: "dispute.stop_auto",
          });
        }
      }
      return buttons;
    },
    checkRateLimit: config.databaseUrl
      ? (id) => checkOwnerRateLimit(`tg_cb:${id}`, 60, 60)
      : undefined,
  };
}

export async function replyHtmlCard(ctx: Context, card: CardOutput): Promise<void> {
  await ctx.reply(card.text, {
    parse_mode: "HTML",
    link_preview_options: LINK_PREVIEW_OFF,
    reply_markup: card.replyMarkup,
  });
}

export async function editHtmlCard(
  ctx: Context,
  card: { text: string; replyMarkup?: InlineKeyboard }
): Promise<"edited" | "unchanged" | "replied"> {
  try {
    await ctx.editMessageText(card.text, {
      parse_mode: "HTML",
      link_preview_options: LINK_PREVIEW_OFF,
      reply_markup: card.replyMarkup ?? EMPTY_KEYBOARD,
    });
    return "edited";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/message is not modified/i.test(msg)) {
      return "unchanged";
    }
    console.warn("[ownerCards] editMessageText failed", redactSecrets(err));
    try {
      await ctx.reply(card.text, {
        parse_mode: "HTML",
        link_preview_options: LINK_PREVIEW_OFF,
        reply_markup: card.replyMarkup,
      });
      return "replied";
    } catch {
      return "unchanged";
    }
  }
}

function parseBackTag(tag: string | undefined): string {
  if (!tag) return "ov:o:a:a:0";
  const pMatch = /^p(\d+)$/.exec(tag);
  if (pMatch) return `ov:p:${pMatch[1]}`;
  const kMatch = /^k(\d+)$/.exec(tag);
  if (kMatch) return `ov:k:${kMatch[1]}`;
  const oMatch = /^([apbch])([aopnf])(\d+)$/.exec(tag);
  if (oMatch) return `ov:o:${oMatch[1]}:${oMatch[2]}:${oMatch[3]}`;
  return "ov:o:a:a:0";
}

function parsePage(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100 ? n : 0;
}

export async function loadPendingItems(
  ownerId: string,
  ordersFn: OwnerCardsDeps["orders"]
): Promise<OwnerOrderItem[]> {
  const kinds = ["booking", "customs", "physical"] as const;
  const lists = await Promise.all(
    kinds.map((kind) => ordersFn(ownerId, { kind, status: "open", limit: 15 }))
  );
  return lists.flat();
}

export async function loadOrdersForFilter(
  ownerId: string,
  kind: "all" | "payment" | "booking" | "customs" | "physical",
  status: "all" | "open" | "paid" | "pending" | "failed",
  ordersFn: OwnerCardsDeps["orders"]
): Promise<OwnerOrderItem[]> {
  const qKind = kind === "all" ? undefined : kind;
  const qStatus = status === "all" ? undefined : status;
  return ordersFn(ownerId, {
    ...(qKind ? { kind: qKind } : {}),
    ...(qStatus ? { status: qStatus } : {}),
    limit: 30,
  });
}

export async function handleOwnerCardCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerCardsDeps
): Promise<boolean> {
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data.startsWith("ov:")) return false;
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return true;

  const ownerId = String(ctx.from!.id);
  const parts = data.split(":");
  const view = parts[1] ?? "";

  if (view === "noop") {
    await safeAnswerCallback(ctx);
    return true;
  }

  if (deps.checkRateLimit) {
    try {
      const allowed = await deps.checkRateLimit(ownerId);
      if (!allowed) {
        await safeAnswerCallback(ctx, {
          text: "Слишком много нажатий. Подожди минуту.",
          show_alert: true,
        });
        return true;
      }
    } catch (err) {
      console.warn("[ownerCards] rate limit check failed", redactSecrets(err));
    }
  }

  try {
    switch (view) {
      case "home": {
        const chatId = String(ctx.chat?.id ?? ownerId);
        let registered = false;
        try {
          registered = await deps.isChatRegistered(chatId);
        } catch {
          registered = false;
        }
        const card = buildOwnerHomeView({ registered, publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "ai": {
        const card = buildAiControlView({ publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "o": {
        const kind = decodeKindFilter(parts[2] ?? "");
        const status = decodeStatusFilter(parts[3] ?? "");
        if (!kind || !status) {
          await safeAnswerCallback(ctx, { text: "Некорректный фильтр.", show_alert: true });
          return true;
        }
        const page = parsePage(parts[4]);
        const items = await loadOrdersForFilter(ownerId, kind, status, deps.orders);
        const card = buildOrdersView({
          kind,
          status,
          page,
          items,
          publicBaseUrl: deps.publicBaseUrl,
        });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "od": {
        const kind = decodeItemKindCode(parts[2] ?? "");
        const id = parts[3] ?? "";
        const backTag = parts[4];
        if (!kind || !/^[A-Za-z0-9_-]{4,48}$/.test(id)) {
          await safeAnswerCallback(ctx, { text: "Некорректный заказ.", show_alert: true });
          return true;
        }
        const order = await deps.orderDetail(ownerId, kind, id);
        const card = buildOrderDetailView({
          order,
          backCb: parseBackTag(backTag),
          refreshCb: data,
          assistantEnabled: deps.assistantEnabled,
          publicBaseUrl: deps.publicBaseUrl,
        });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "p": {
        const page = parsePage(parts[2]);
        const items = await loadPendingItems(ownerId, deps.orders);
        const card = buildPendingView({ items, page, publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "k": {
        const page = parsePage(parts[2]);
        const report = await deps.stuck(ownerId, 30);
        const card = buildStuckView({ report, page, publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "d": {
        const period = parts[2] === "w" ? "weekly" : "daily";
        const digest = await deps.digest(ownerId, period);
        const card = buildDigestView({ digest, publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "s": {
        const [health, ready] = await Promise.all([deps.health(ownerId), deps.siteReady()]);
        const card = buildStatusView({ health, siteReady: ready, publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "pin": {
        const [health, ready] = await Promise.all([deps.health(ownerId), deps.siteReady()]);
        const card = buildStatusView({
          health,
          siteReady: ready,
          publicBaseUrl: deps.publicBaseUrl,
          pinnedNotice: "Закреплено в шапке чата",
        });
        await editHtmlCard(ctx, card);
        const chatId = ctx.chat?.id;
        const msgId = ctx.callbackQuery?.message?.message_id;
        if (chatId && msgId) {
          try {
            await ctx.api.pinChatMessage(chatId, msgId, { disable_notification: true });
            await safeAnswerCallback(ctx, { text: "📌 Статус закреплён в чате" });
          } catch (err) {
            console.warn("[ownerCards] pinChatMessage failed", redactSecrets(err));
            await safeAnswerCallback(ctx, {
              text: "Не удалось закрепить сообщение.",
              show_alert: true,
            });
          }
        } else {
          await safeAnswerCallback(ctx, { text: "Сообщение не найдено.", show_alert: true });
        }
        return true;
      }

      case "pause": {
        const status = await deps.intake(ownerId);
        const lines = [formatIntakeStatus(status)];
        if (!deps.assistantEnabled) {
          lines.push("", "ℹ️ Управление кнопками выключено (OWNER_ASSISTANT_ENABLED=false).");
        }
        const kb = buildPauseMenuKeyboard(status).row().text("🏠 Меню", "ov:home");
        try {
          await ctx.editMessageText(lines.join("\n"), { reply_markup: kb });
          await safeAnswerCallback(ctx);
        } catch {
          await ctx.reply(lines.join("\n"), { reply_markup: kb });
          await safeAnswerCallback(ctx);
        }
        return true;
      }

      case "m": {
        const page = parsePage(parts[2]);
        const queue = await deps.queue(ownerId, 20);
        const card = buildModerationView({
          queue,
          page,
          assistantEnabled: deps.assistantEnabled,
          adminBaseUrl: deps.adminBaseUrl,
          publicBaseUrl: deps.publicBaseUrl,
        });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "c": {
        const state = parts[2] === "e" ? "enabled" : "pending";
        const page = parsePage(parts[3]);
        const list = await deps.creators(ownerId, state, 20);
        const card = buildCreatorsView({
          list,
          state,
          page,
          assistantEnabled: deps.assistantEnabled,
          adminBaseUrl: deps.adminBaseUrl,
          publicBaseUrl: deps.publicBaseUrl,
        });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "u": {
        const page = parsePage(parts[2]);
        const summary = await deps.supportSummary(ownerId);
        const card = buildSupportView({ summary, page, publicBaseUrl: deps.publicBaseUrl });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "ut": {
        const threadId = parts[2] ?? "";
        if (!/^[0-9a-f-]{36}$/i.test(threadId)) {
          await safeAnswerCallback(ctx, { text: "Некорректный чат.", show_alert: true });
          return true;
        }
        const [summary, selectedThread] = await Promise.all([
          deps.supportSummary(ownerId),
          deps.supportThread(ownerId, threadId),
        ]);
        const card = buildSupportView({
          summary,
          page: 0,
          selectedThread,
          publicBaseUrl: deps.publicBaseUrl,
        });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      case "dsp": {
        const disputeId = parts[2] ?? "";
        if (!/^[A-Za-z0-9_-]{4,48}$/.test(disputeId)) {
          await safeAnswerCallback(ctx, { text: "Некорректный диспут.", show_alert: true });
          return true;
        }
        const dispute = await deps.dispute(ownerId, disputeId);
        const stopButtons = deps.disputeStopButtons
          ? await deps.disputeStopButtons(ownerId, dispute)
          : extractActionButtons(dispute.stop_button ? [dispute.stop_button] : []);
        const card = buildDisputeView({
          dispute,
          assistantEnabled: deps.assistantEnabled,
          stopButtons,
          publicBaseUrl: deps.publicBaseUrl,
        });
        const st = await editHtmlCard(ctx, card);
        await safeAnswerCallback(ctx, st === "unchanged" ? { text: "Актуально" } : undefined);
        return true;
      }

      default:
        await safeAnswerCallback(ctx, { text: "Неизвестная команда меню.", show_alert: true });
        return true;
    }
  } catch (err) {
    console.warn("[ownerCards] callback failed", redactSecrets(err));
    await safeAnswerCallback(ctx, { text: ownerApiErrorText(err), show_alert: true });
    return true;
  }
}
