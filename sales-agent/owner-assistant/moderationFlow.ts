import { InlineKeyboard, type Context } from "grammy";
import { config } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { redactSecrets } from "../shared/security/redact.js";
import {
  buildConfirmKeyboard,
  formatConfirmPrompt,
  safeAnswerCallback,
} from "./actionCallbacks.js";
import { buildCreatorsView, buildModerationView } from "./cardsView.js";
import { replyHtmlCard } from "./cardsCallbacks.js";
import { actionButtonStyle, extractActionButtons } from "./eventFormat.js";
import {
  fetchModerationQueue,
  fetchPendingCreators,
  issueOwnerAction,
  ownerApiErrorText,
  stepOwnerAction,
  type CreatorList,
  type CreatorListItem,
  type IssueActionInput,
  type IssueActionResult,
  type ModerationQueue,
  type ModerationQueueItem,
  type StepActionResult,
} from "./ownerApi.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import { safeIso, safeText, shortRef } from "./textSafety.js";

export const TAKEDOWN_CALLBACK_PREFIX = "omt:";
export const TAKEDOWN_PROMPT_HEAD = "🗑 Снять контент по жалобе";
export const TAKEDOWN_REASON_MIN = 3;
export const TAKEDOWN_REASON_MAX = 300;

const REPORT_ID_RE = /^[A-Za-z0-9_-]{8,48}$/;
const REF_LINE_RE = /^ref:([A-Za-z0-9_-]{8,48})$/m;

export type OwnerModerationDeps = {
  assistantEnabled: boolean;
  queue(ownerId: string, limit: number): Promise<ModerationQueue>;
  creators(ownerId: string, state: "pending" | "enabled", limit: number): Promise<CreatorList>;
  issue(ownerId: string, input: IssueActionInput): Promise<IssueActionResult>;
  step(ownerId: string, token: string, idempotencyKey?: string): Promise<StepActionResult>;
  checkRateLimit?(ownerId: string): Promise<boolean>;
  adminBaseUrl?: string;
  publicBaseUrl?: string;
};

export function defaultOwnerModerationDeps(): OwnerModerationDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    queue: (id, limit) => fetchModerationQueue(id, limit),
    creators: (id, state, limit) => fetchPendingCreators(id, state, limit),
    issue: (id, input) => issueOwnerAction(id, input),
    step: (id, tok, idem) => stepOwnerAction(id, tok, idem),
    checkRateLimit: config.databaseUrl
      ? (id) => checkOwnerRateLimit(`tg_cb:${id}`, 30, 60)
      : undefined,
    adminBaseUrl: config.siteBaseUrl,
    publicBaseUrl: config.publicBaseUrl,
  };
}

function adminLink(base: string | undefined, path: string | undefined, fallback: string): string {
  const p = path && path.startsWith("/") ? path : fallback;
  const host = (base ?? "").replace(/\/+$/, "");
  return host ? `${host}${p}` : p;
}

export function takedownCallbackData(reportId: string): string | null {
  if (!REPORT_ID_RE.test(reportId)) return null;
  const data = `${TAKEDOWN_CALLBACK_PREFIX}${reportId}`;
  return Buffer.byteLength(data, "utf8") > 64 ? null : data;
}

export function formatReportCard(item: ModerationQueueItem, adminBase?: string): string {
  const lines = [
    `🚩 Жалоба …${shortRef(item.id)} · v${Number(item.version) || 0}`,
    `Причина: ${safeText(item.reason, 80) || "—"}`,
  ];
  if (item.content_title || item.content_id) {
    const kind = safeText(item.content_kind, 20);
    const state = item.content_published ? "опубликован" : "скрыт";
    lines.push(
      `Контент: ${safeText(item.content_title, 100) || `…${shortRef(item.content_id)}`}${kind ? ` (${kind}, ${state})` : ` (${state})`}`
    );
  } else {
    lines.push("Контент: не привязан (снятие недоступно)");
  }
  if (item.creator_slug) lines.push(`Автор: @${safeText(item.creator_slug, 40)}`);
  if (item.reporter) lines.push(`Подал: ${safeText(item.reporter, 60)}`);
  if (item.detail) lines.push(`Текст жалобы (от пользователя): «${safeText(item.detail, 240)}»`);
  const at = safeIso(item.created_at);
  if (at) lines.push(`Создана: ${at}`);
  lines.push(`Админка: ${adminLink(adminBase, item.admin_path, "/admin?tab=reports")}`);
  return lines.join("\n");
}

export function reportKeyboard(
  item: ModerationQueueItem,
  actionsEnabled: boolean
): InlineKeyboard | undefined {
  if (!actionsEnabled) return undefined;
  const kb = new InlineKeyboard();
  let any = false;
  for (const btn of extractActionButtons(item.buttons)) {
    const style = actionButtonStyle(btn.action);
    kb.text(style ? { text: btn.label, style } : btn.label, btn.token);
    any = true;
  }
  if (item.can_takedown) {
    const data = takedownCallbackData(item.id);
    if (data) {
      if (any) kb.row();
      kb.text({ text: "🗑 Снять контент…", style: "danger" }, data);
      any = true;
    }
  }
  return any ? kb : undefined;
}

function creatorKycLine(item: CreatorListItem): string {
  if (item.kyc_verified) {
    const at = safeIso(item.kyc_verified_at);
    return `KYC: ✅ подтверждён${at ? ` (${at})` : ""}`;
  }
  if (item.kyc_under_review) {
    const at = safeIso(item.kyc_under_review_at);
    return `KYC: 🔎 на проверке${at ? ` (${at})` : ""}`;
  }
  return "KYC: ❌ нет отметки";
}

export function formatCreatorCard(item: CreatorListItem, adminBase?: string): string {
  const lines = [
    `🧑‍🎤 Креатор @${safeText(item.slug, 40)}${item.display_name ? ` · ${safeText(item.display_name, 60)}` : ""}`,
    `Статус: ${item.enabled ? "активен" : "ждёт активации"} · v${Number(item.version) || 0}`,
    creatorKycLine(item),
  ];
  if (item.owner) lines.push(`Владелец: ${safeText(item.owner, 60)}`);
  const at = safeIso(item.created_at);
  if (at) lines.push(`Создан: ${at}`);
  if (item.approve_blocked === "kyc_required") {
    lines.push("⛔ Активация недоступна без KYC — используй кнопки ниже (в боте).");
  }
  const deep = adminLink(adminBase, item.admin_path, "/admin?tab=creators");
  if (deep.startsWith("http")) {
    lines.push(`Админка (поиск): ${deep}`);
  }
  return lines.join("\n");
}

export function creatorKeyboard(
  item: CreatorListItem,
  actionsEnabled: boolean,
  adminBase?: string
): InlineKeyboard | undefined {
  const kb = new InlineKeyboard();
  let any = false;
  if (actionsEnabled) {
    const buttons = extractActionButtons(item.buttons);
    buttons.forEach((btn, idx) => {
      const style = actionButtonStyle(btn.action);
      kb.text(style ? { text: btn.label, style } : btn.label, btn.token);
      any = true;
      if (idx % 2 === 1 && idx < buttons.length - 1) kb.row();
    });
  }
  const deep = adminLink(adminBase, item.admin_path, "/admin?tab=creators");
  if (deep.startsWith("http")) {
    if (any) kb.row();
    kb.url("🌐 В админке", deep);
    any = true;
  }
  return any ? kb : undefined;
}

async function rateLimited(ownerId: string, deps: OwnerModerationDeps): Promise<boolean> {
  if (!deps.checkRateLimit) return false;
  try {
    return !(await deps.checkRateLimit(ownerId));
  } catch (err) {
    console.warn("[ownerModeration] rate limit check failed", redactSecrets(err));
    return false;
  }
}

export async function handleModerationCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerModerationDeps
): Promise<void> {
  const q = await deps.queue(ownerId, 10);
  if (!q.items.length) {
    await ctx.reply("Жалоб в очереди нет.");
    return;
  }
  await replyHtmlCard(
    ctx,
    buildModerationView({
      queue: q,
      page: 0,
      assistantEnabled: deps.assistantEnabled,
      adminBaseUrl: deps.adminBaseUrl,
      publicBaseUrl: deps.publicBaseUrl ?? "",
    })
  );
}

export async function handleCreatorsCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerModerationDeps
): Promise<void> {
  const arg = ctx.match?.toString().trim().toLowerCase() ?? "";
  if (arg && arg !== "pending" && arg !== "active") {
    await ctx.reply("Использование: /creators [active] — по умолчанию креаторы, ждущие активации.");
    return;
  }
  const state = arg === "active" ? "enabled" : "pending";
  const list = await deps.creators(ownerId, state, 10);
  if (!list.items.length) {
    await ctx.reply(state === "enabled" ? "Активных креаторов нет." : "Креаторов, ждущих активации, нет.");
    return;
  }
  await replyHtmlCard(
    ctx,
    buildCreatorsView({
      list,
      state,
      page: 0,
      assistantEnabled: deps.assistantEnabled,
      adminBaseUrl: deps.adminBaseUrl,
      publicBaseUrl: deps.publicBaseUrl ?? "",
    })
  );
}

/** Issues a takedown token with the owner's reason and moves it to the confirm prompt. */
async function startTakedownConfirm(
  ctx: Context,
  ownerId: string,
  reportId: string,
  reason: string,
  idemKey: string,
  deps: OwnerModerationDeps
): Promise<void> {
  const issued = await deps.issue(ownerId, {
    action: "report.takedown",
    object_type: "content_report",
    object_id: reportId,
    payload: { reason },
  });
  const stepRes = await deps.step(ownerId, issued.token, idemKey);
  if (!stepRes.needs_confirm || !stepRes.confirm_token) {
    throw new Error("expected 2-step confirmation for report.takedown");
  }
  const text = [
    formatConfirmPrompt(stepRes, ""),
    `Причина: ${safeText(reason, TAKEDOWN_REASON_MAX)}`,
  ].join("\n");
  await ctx.reply(text, { reply_markup: buildConfirmKeyboard(stepRes.confirm_token) });
}

function validReason(raw: string): string | null {
  const reason = raw.replace(/\s+/g, " ").trim();
  const len = Array.from(reason).length;
  if (len < TAKEDOWN_REASON_MIN || len > TAKEDOWN_REASON_MAX) return null;
  return reason;
}

const REASON_RULE = `Причина — от ${TAKEDOWN_REASON_MIN} до ${TAKEDOWN_REASON_MAX} символов.`;

export async function handleTakedownCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerModerationDeps
): Promise<void> {
  const raw = ctx.match?.toString().trim() ?? "";
  const space = raw.search(/\s/);
  const reportId = space === -1 ? raw : raw.slice(0, space);
  const reasonRaw = space === -1 ? "" : raw.slice(space + 1);
  if (!REPORT_ID_RE.test(reportId)) {
    await ctx.reply(`Использование: /takedown <id жалобы> <причина>. ${REASON_RULE}`);
    return;
  }
  if (!deps.assistantEnabled) {
    await ctx.reply("Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).");
    return;
  }
  const reason = validReason(reasonRaw);
  if (!reason) {
    await ctx.reply(`Нужна причина снятия. ${REASON_RULE}`);
    return;
  }
  if (await rateLimited(ownerId, deps)) {
    await ctx.reply("Слишком много действий. Подожди минуту.");
    return;
  }
  const msgId = ctx.message?.message_id ?? Date.now();
  await startTakedownConfirm(ctx, ownerId, reportId, reason, `tgstep:cmd:${msgId}`, deps);
}

/** Handles the omt: button: asks for the reason with a force-reply prompt. */
export async function handleModerationCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerModerationDeps
): Promise<boolean> {
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data.startsWith(TAKEDOWN_CALLBACK_PREFIX)) return false;
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return true;
  const ownerId = String(ctx.from!.id);

  if (!deps.assistantEnabled) {
    await safeAnswerCallback(ctx, {
      text: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
      show_alert: true,
    });
    return true;
  }
  if (await rateLimited(ownerId, deps)) {
    await safeAnswerCallback(ctx, { text: "Слишком много нажатий. Подожди минуту.", show_alert: true });
    return true;
  }
  const reportId = data.slice(TAKEDOWN_CALLBACK_PREFIX.length);
  if (!REPORT_ID_RE.test(reportId)) {
    await safeAnswerCallback(ctx, { text: "Некорректная жалоба.", show_alert: true });
    return true;
  }
  await safeAnswerCallback(ctx, { text: "Укажи причину ответом" });
  try {
    await ctx.reply(
      [
        `${TAKEDOWN_PROMPT_HEAD} …${shortRef(reportId)}`,
        `Ответь на это сообщение причиной снятия. ${REASON_RULE}`,
        "Контент скроется только после отдельного подтверждения.",
        `ref:${reportId}`,
      ].join("\n"),
      {
        reply_markup: {
          force_reply: true,
          input_field_placeholder: "Причина снятия",
          selective: true,
        },
      }
    );
  } catch (err) {
    console.warn("[ownerModeration] prompt failed", redactSecrets(err));
  }
  return true;
}

/** Consumes the owner's reply to the takedown prompt; returns true when the message was handled. */
export async function handleTakedownReply(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerModerationDeps
): Promise<boolean> {
  const replied = ctx.message?.reply_to_message;
  if (!replied || !replied.from || replied.from.id !== ctx.me.id) return false;
  const promptText = replied.text ?? "";
  if (!promptText.startsWith(TAKEDOWN_PROMPT_HEAD)) return false;
  const reportId = REF_LINE_RE.exec(promptText)?.[1];
  if (!reportId) return false;
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return true;
  const ownerId = String(ctx.from!.id);

  try {
    if (!deps.assistantEnabled) {
      await ctx.reply("Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).");
      return true;
    }
    const reason = validReason(ctx.message?.text ?? "");
    if (!reason) {
      await ctx.reply(`Причина не принята. ${REASON_RULE} Ответь на сообщение с запросом ещё раз.`);
      return true;
    }
    if (await rateLimited(ownerId, deps)) {
      await ctx.reply("Слишком много действий. Подожди минуту.");
      return true;
    }
    const msgId = ctx.message?.message_id ?? Date.now();
    await startTakedownConfirm(ctx, ownerId, reportId, reason, `tgstep:rt:${msgId}`, deps);
  } catch (err) {
    console.warn("[ownerModeration] takedown reply failed", redactSecrets(err));
    await ctx.reply(ownerApiErrorText(err));
  }
  return true;
}
