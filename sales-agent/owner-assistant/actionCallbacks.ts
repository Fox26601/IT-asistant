import { InlineKeyboard, type Context } from "grammy";
import type { InlineKeyboardMarkup } from "grammy/types";
import { config } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { redactSecrets } from "../shared/security/redact.js";
import { formatIntakeStatus } from "./digestFormat.js";
import { buildActionInlineKeyboard, extractActionButtons } from "./eventFormat.js";
import {
  executeOwnerAction,
  fetchOwnerIntake,
  issueOwnerAction,
  ownerApiErrorText,
  stepOwnerAction,
  type ExecuteActionResult,
  type IntakePauseStatus,
  type IssueActionInput,
  type IssueActionResult,
  type StepActionResult,
} from "./ownerApi.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import {
  buildPauseMenuKeyboard,
  formatPausePreview,
  parsePauseArgs,
  parsePauseCallback,
  targetLabelRu,
  type PauseActionSpec,
} from "./pauseCommand.js";
import { safeIso, safeText, shortRef } from "./textSafety.js";

export type OwnerWriteDeps = {
  assistantEnabled: boolean;
  intake(ownerId: string): Promise<IntakePauseStatus>;
  issue(ownerId: string, input: IssueActionInput): Promise<IssueActionResult>;
  step(ownerId: string, token: string, idempotencyKey?: string): Promise<StepActionResult>;
  execute(ownerId: string, token: string, idempotencyKey?: string): Promise<ExecuteActionResult>;
  checkRateLimit?(ownerId: string): Promise<boolean>;
};

export function defaultOwnerWriteDeps(): OwnerWriteDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    intake: (id) => fetchOwnerIntake(id),
    issue: (id, input) => issueOwnerAction(id, input),
    step: (id, tok, idem) => stepOwnerAction(id, tok, idem),
    execute: (id, tok, idem) => executeOwnerAction(id, tok, idem),
    checkRateLimit: config.databaseUrl
      ? (id) => checkOwnerRateLimit(`tg_cb:${id}`, 30, 60)
      : undefined,
  };
}

const ACTION_DONE_RU: Record<string, string> = {
  "booking.confirm": "✅ Бронь подтверждена",
  "booking.cancel": "❌ Бронь отменена",
  "customs.accept": "👍 Кастом принят в работу",
  "customs.fulfill": "✅ Кастом выполнен",
  "customs.cancel": "❌ Кастом отменён",
  "physical_order.mark_shipped": "📦 Физический заказ отмечен отправленным",
  "physical_order.cancel": "❌ Физический заказ отменён",
  "intake.set_pause": "⏸ Настройки приёма заказов обновлены",
  "dispute.stop_auto": "🛑 Авто-оспаривание остановлено",
  "report.dismiss": "🚫 Жалоба отклонена",
  "report.resolve": "✅ Жалоба закрыта как решённая",
  "report.takedown": "🗑 Контент снят, жалоба закрыта",
  "creator.approve": "✅ Креатор активирован",
  "creator.disable": "⛔ Креатор отключён",
  "creator.kyc_verify": "✅ KYC отмечен как подтверждённый",
  "creator.kyc_remind": "✉️ Напоминание о верификации отправлено",
  "creator.kyc_review": "🔎 KYC отмечен «на проверке»",
  "creator.reject": "🚫 Заявка креатора отклонена",
};

const OBJECT_LABEL_RU: Record<string, string> = {
  content_report: "жалоба",
  creator_profile: "креатор",
};

function objectLabelRu(objectType: string | undefined): string {
  return (objectType && OBJECT_LABEL_RU[objectType]) || "заказ";
}

const ACTION_CONFIRM_RU: Record<string, string> = {
  "booking.cancel": "⚠️ Подтвердить отмену брони?",
  "customs.fulfill": "⚠️ Отметить кастом выполненным?",
  "customs.cancel": "⚠️ Подтвердить отмену кастома?",
  "physical_order.mark_shipped": "⚠️ Отметить физический заказ отправленным?",
  "physical_order.cancel": "⚠️ Подтвердить отмену физического заказа?",
  "intake.set_pause": "⚠️ Подтвердить изменение режима приёма?",
  "report.takedown": "⚠️ Снять контент и закрыть жалобу? Контент будет скрыт с сайта.",
  "creator.approve": "⚠️ Активировать креатора? Профиль станет публичным.",
  "creator.disable": "⚠️ Отключить креатора? Профиль пропадёт с сайта.",
  "creator.kyc_verify": "⚠️ Отметить KYC как подтверждённый? После этого можно будет активировать.",
  "creator.kyc_remind": "⚠️ Отправить креатору письмо-напоминание о верификации личности (kiniks SMTP)?",
  "creator.kyc_review": "⚠️ Пометить KYC как «на проверке»?",
  "creator.reject": "⚠️ Отклонить заявку креатора? Профиль пропадёт из очереди ожидания.",
};

export function buildConfirmKeyboard(confirmToken: string): InlineKeyboard {
  const cbData = `oa2:${confirmToken}`;
  if (Buffer.byteLength(cbData, "utf8") > 64) {
    throw new Error("confirm_token exceeds telegram callback_data limit");
  }
  return new InlineKeyboard()
    .text({ text: "🔴 Да, подтвердить", style: "danger" }, cbData)
    .text("Отмена", "oa_cancel");
}

function summarizeOutcome(res: {
  action: string;
  object_type: string;
  object_id: string;
  status?: string;
}): string {
  if (res.action === "intake.set_pause") {
    const target =
      res.object_id === "bookings" || res.object_id === "customs" || res.object_id === "both"
        ? targetLabelRu(res.object_id)
        : safeText(res.object_id, 20);
    if (res.status === "active") return `▶️ Приём возобновлён (${target})`;
    return `⏸ Приём поставлен на паузу (${target})`;
  }
  if (res.action === "dispute.stop_auto") {
    return `🛑 Авто-оспаривание диспута остановлено (id: …${shortRef(res.object_id)}) [${safeText(res.status, 24)}]`;
  }
  const head = ACTION_DONE_RU[res.action] ?? `✅ Выполнено (${safeText(res.action, 40)})`;
  const ref = res.object_id ? ` · ${objectLabelRu(res.object_type)} …${shortRef(res.object_id)}` : "";
  const st = res.status ? ` [${safeText(res.status, 24)}]` : "";
  return `${head}${ref}${st}`;
}

export function formatConfirmPrompt(
  stepRes: StepActionResult,
  baseText: string,
  pauseSpec?: PauseActionSpec
): string {
  const lines: string[] = [];
  if (baseText) lines.push(baseText, "");
  if (stepRes.action === "intake.set_pause") {
    const preview = stepRes.preview ?? {};
    const target =
      pauseSpec?.target ??
      (preview.target === "bookings" || preview.target === "customs" || preview.target === "both"
        ? preview.target
        : stepRes.object_id === "bookings" || stepRes.object_id === "customs"
          ? stepRes.object_id
          : "both");
    const paused =
      pauseSpec?.paused ??
      (typeof preview.paused === "boolean"
        ? preview.paused
        : preview.target_status === "paused");
    const summaryTtlMatch =
      typeof preview.summary === "string" ? /\bttl=(\d+)m\b/.exec(preview.summary) : null;
    const ttlMinutes =
      pauseSpec?.ttlMinutes ??
      (Number(preview.ttl_minutes ?? (summaryTtlMatch ? summaryTtlMatch[1] : 0)) || 0);
    const reason =
      pauseSpec?.reason ?? (typeof preview.reason === "string" ? preview.reason : undefined);
    lines.push(formatPausePreview({ target, paused, ttlMinutes, reason }));
    if (paused && typeof preview.pause_until === "string" && preview.pause_until) {
      lines.push(`До: ${safeIso(preview.pause_until)}`);
    }
  } else {
    lines.push(ACTION_CONFIRM_RU[stepRes.action] ?? `⚠️ Подтвердить ${safeText(stepRes.action, 40)}?`);
    if (stepRes.object_id) {
      const label = objectLabelRu(stepRes.object_type);
      lines.push(`${label[0].toUpperCase()}${label.slice(1)}: …${shortRef(stepRes.object_id)}`);
    }
    if (typeof stepRes.preview?.summary === "string" && stepRes.preview.summary) {
      lines.push(`Детали: ${safeText(stepRes.preview.summary, 300)}`);
    }
    const curStatus =
      stepRes.expected_status ??
      (typeof stepRes.preview?.current_status === "string"
        ? stepRes.preview.current_status
        : undefined);
    if (curStatus) lines.push(`Текущий статус: ${safeText(curStatus, 24)}`);
  }
  return lines.join("\n");
}

function stripStatusFooter(text: string): string {
  return text
    .replace(/\n*(?:⚠️[\s\S]*|✖️ Действие отменено)$/g, "")
    .trim();
}

export async function safeAnswerCallback(
  ctx: Context,
  opts?: { text?: string; show_alert?: boolean }
): Promise<void> {
  try {
    await ctx.answerCallbackQuery(opts);
  } catch {
    /* expired callback query */
  }
}

export const EMPTY_KEYBOARD: InlineKeyboardMarkup = { inline_keyboard: [] };

export async function safeEditCard(
  ctx: Context,
  text: string,
  replyMarkup?: InlineKeyboard | InlineKeyboardMarkup
): Promise<void> {
  try {
    await ctx.editMessageText(text, {
      reply_markup: replyMarkup ?? EMPTY_KEYBOARD,
    });
  } catch (err) {
    console.warn("[ownerCallback] editMessageText failed", redactSecrets(err));
    try {
      await ctx.reply(text, {
        reply_markup: replyMarkup,
      });
    } catch {
      /* ignore */
    }
  }
}

async function startPauseConfirm(
  ownerId: string,
  spec: PauseActionSpec,
  deps: OwnerWriteDeps
): Promise<{ text: string; keyboard: InlineKeyboard }> {
  const issued = await deps.issue(ownerId, {
    action: "intake.set_pause",
    object_type: "site_setting",
    object_id: spec.target,
    payload: {
      target: spec.target,
      paused: spec.paused,
      ttl_minutes: spec.ttlMinutes,
      ...(spec.reason ? { reason: spec.reason } : {}),
    },
  });
  const stepRes = await deps.step(ownerId, issued.token);
  if (!stepRes.needs_confirm || !stepRes.confirm_token) {
    throw new Error("expected 2-step confirmation for intake.set_pause");
  }
  return {
    text: formatConfirmPrompt(stepRes, "", spec),
    keyboard: buildConfirmKeyboard(stepRes.confirm_token),
  };
}

export async function handleOwnerPauseCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerWriteDeps
): Promise<void> {
  const rawArgs = ctx.match?.toString() ?? "";
  const parsed = parsePauseArgs(rawArgs);
  if (parsed === "invalid") {
    await ctx.reply(
      [
        "Использование:",
        "/pause — текущее состояние и меню кнопок",
        "/pause bookings 24h [причина] — пауза броней (6h, 24h, 72h, manual)",
        "/pause customs 6h [причина] — пауза кастомов",
        "/pause both manual [причина] — пауза всего вручную",
        "/pause resume [bookings|customs|both] — возобновить приём",
      ].join("\n")
    );
    return;
  }

  if (parsed === "status") {
    const status = await deps.intake(ownerId);
    const lines = [formatIntakeStatus(status)];
    if (!deps.assistantEnabled) {
      lines.push("", "ℹ️ Управление кнопками выключено (OWNER_ASSISTANT_ENABLED=false).");
    }
    await ctx.reply(lines.join("\n"), {
      reply_markup: buildPauseMenuKeyboard(status),
    });
    return;
  }

  if (!deps.assistantEnabled) {
    await ctx.reply("Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).");
    return;
  }

  const prompt = await startPauseConfirm(ownerId, parsed, deps);
  await ctx.reply(prompt.text, { reply_markup: prompt.keyboard });
}

export async function handleOwnerCallbackQuery(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerWriteDeps
): Promise<void> {
  // Strictly ignore non-owners, groups, channels, and bots before any site call.
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return;

  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data) return;

  const ownerId = String(ctx.from!.id);
  const msgText = ctx.callbackQuery?.message?.text ?? "";

  if (data === "oa_cancel") {
    await safeAnswerCallback(ctx, { text: "Отменено" });
    const base = stripStatusFooter(msgText);
    const updated = base ? `${base}\n\n✖️ Действие отменено` : "✖️ Действие отменено";
    await safeEditCard(ctx, updated, EMPTY_KEYBOARD);
    return;
  }

  if (!data.startsWith("oa:") && !data.startsWith("oa2:") && !data.startsWith("op:")) {
    return;
  }

  if (!deps.assistantEnabled) {
    await safeAnswerCallback(ctx, {
      text: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
      show_alert: true,
    });
    return;
  }

  if (deps.checkRateLimit) {
    try {
      const allowed = await deps.checkRateLimit(ownerId);
      if (!allowed) {
        await safeAnswerCallback(ctx, {
          text: "Слишком много нажатий. Подожди минуту.",
          show_alert: true,
        });
        return;
      }
    } catch (err) {
      console.warn("[ownerCallback] rate limit check failed", redactSecrets(err));
    }
  }

  const cbId = ctx.callbackQuery?.id || `${Date.now()}`;

  try {
    if (data.startsWith("op:")) {
      const spec = parsePauseCallback(data);
      if (!spec) {
        await safeAnswerCallback(ctx, { text: "Неизвестная команда паузы.", show_alert: true });
        return;
      }
      const prompt = await startPauseConfirm(ownerId, spec, deps);
      await safeAnswerCallback(ctx, { text: "Требуется подтверждение" });
      await safeEditCard(ctx, prompt.text, prompt.keyboard);
      return;
    }

    if (data.startsWith("oa:")) {
      const token = data;
      const stepRes = await deps.step(ownerId, token, `tgstep:${cbId}`);
      if (stepRes.executed) {
        const base = stripStatusFooter(msgText);
        const summary = summarizeOutcome(stepRes);
        const nextText = base ? `${base}\n\n${summary}` : summary;
        const nextBtns = extractActionButtons(stepRes.next_actions);
        const nextKb = buildActionInlineKeyboard(nextBtns) ?? EMPTY_KEYBOARD;
        await safeAnswerCallback(ctx, { text: "Выполнено" });
        await safeEditCard(ctx, nextText, nextKb);
        return;
      }
      if (stepRes.needs_confirm && stepRes.confirm_token) {
        const base = stripStatusFooter(msgText);
        const confirmText = formatConfirmPrompt(stepRes, base);
        const confirmKb = buildConfirmKeyboard(stepRes.confirm_token);
        await safeAnswerCallback(ctx, { text: "Требуется подтверждение" });
        await safeEditCard(ctx, confirmText, confirmKb);
        return;
      }
      await safeAnswerCallback(ctx, { text: "Неожиданный ответ сайта.", show_alert: true });
      return;
    }

    if (data.startsWith("oa2:")) {
      const confirmToken = data.slice(4).trim();
      const execRes = await deps.execute(ownerId, confirmToken, `tgexec:${cbId}`);
      const base = stripStatusFooter(msgText);
      const summary = summarizeOutcome(execRes);
      const finalText = base ? `${base}\n\n${summary}` : summary;
      const nextBtns = extractActionButtons(execRes.next_actions);
      const nextKb = buildActionInlineKeyboard(nextBtns) ?? EMPTY_KEYBOARD;
      await safeAnswerCallback(ctx, { text: "Готово" });
      await safeEditCard(ctx, finalText, nextKb);
      return;
    }
  } catch (err) {
    console.warn("[ownerCallback] action failed", redactSecrets(err));
    await safeAnswerCallback(ctx, {
      text: ownerApiErrorText(err),
      show_alert: true,
    });
  }
}
