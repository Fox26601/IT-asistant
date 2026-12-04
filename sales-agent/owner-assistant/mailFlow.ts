import { InlineKeyboard, type Context } from "grammy";
import { config } from "../config/env.js";
import type { MailboxId } from "../mail/corpMail.js";
import {
  checkMailRequest,
  classifySendError,
  currentMailPolicy,
  mailboxConfigured,
  OWNER_MAIL_DEFAULT_MAILBOX,
  refusalTextRu,
  sendGovernedOwnerMail,
  type GovernedSendResult,
  type MailPolicy,
  type MailRefusal,
  type OwnerMailRequest,
} from "../mail/ownerMailGovernance.js";
import { redactSecrets } from "../shared/security/redact.js";
import { EMPTY_KEYBOARD, safeAnswerCallback, safeEditCard } from "./actionCallbacks.js";
import {
  buildDraft,
  draftIntact,
  pendingAcks,
  pgMailDraftStore,
  type MailDraft,
  type MailDraftStore,
} from "./mailDrafts.js";
import {
  MAIL_TEMPLATES,
  MAIL_USAGE,
  composeMailBody,
  isTemplateId,
  kindCode,
  kindFromCode,
  parseMailArgs,
  templateContent,
  ORDER_ID_RE,
  type MailOrderKind,
  type MailTemplateId,
} from "./mailTemplates.js";
import {
  OwnerApiError,
  executeOwnerAction,
  fetchOrderRecipient,
  issueOwnerAction,
  ownerApiErrorText,
  postMailResult,
  stepOwnerAction,
  type ExecuteActionResult,
  type IssueActionInput,
  type IssueActionResult,
  type StepActionResult,
} from "./ownerApi.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import { maskEmail, safeText, shortRef } from "./textSafety.js";

export type OwnerMailDeps = {
  assistantEnabled: boolean;
  mailEnabled(): boolean;
  policy(): MailPolicy;
  configured(mailbox: MailboxId): boolean;
  store: MailDraftStore;
  recipient(ownerId: string, kind: string, id: string): Promise<string>;
  issue(ownerId: string, input: IssueActionInput): Promise<IssueActionResult>;
  step(ownerId: string, token: string, idempotencyKey?: string): Promise<StepActionResult>;
  execute(ownerId: string, token: string, idempotencyKey?: string): Promise<ExecuteActionResult>;
  mailResult(ownerId: string, draftId: string, outcome: "sent" | "failed", errorCode?: string): Promise<void>;
  send(req: OwnerMailRequest): Promise<GovernedSendResult>;
  now(): number;
};

export function defaultOwnerMailDeps(): OwnerMailDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    mailEnabled: () => config.ownerMailEnabled,
    policy: currentMailPolicy,
    configured: mailboxConfigured,
    store: pgMailDraftStore,
    recipient: (id, kind, orderId) => fetchOrderRecipient(id, kind, orderId),
    issue: (id, input) => issueOwnerAction(id, input),
    step: (id, tok, idem) => stepOwnerAction(id, tok, idem),
    execute: (id, tok, idem) => executeOwnerAction(id, tok, idem),
    mailResult: (id, draftId, outcome, code) => postMailResult(id, draftId, outcome, code),
    send: (req) => sendGovernedOwnerMail(req),
    now: () => Date.now(),
  };
}

const CALLBACK_MAX_BYTES = 64;

function cbData(data: string): string | null {
  return Buffer.byteLength(data, "utf8") <= CALLBACK_MAX_BYTES ? data : null;
}

function mailboxLabel(m: MailboxId): string {
  return m === "kiniks" ? "kiniks (symbolicpleasures)" : "⚠️ личный Gmail (по умолчанию)";
}

function recipientLabel(d: MailDraft): string {
  if (d.recipientKind === "external") return "⚠️ сторонний адрес (не из заказа)";
  const ref = d.orderId ? ` …${shortRef(d.orderId, 8)}` : "";
  return `клиент${d.orderKind ? ` · ${safeText(d.orderKind, 12)}` : ""}${ref}`;
}

/** Card text is rendered from the stored draft only. */
export function renderDraftCard(d: MailDraft, mailEnabled: boolean): { text: string; keyboard: InlineKeyboard } {
  const acks = pendingAcks(d);
  const lines = [
    "✉️ Черновик письма",
    `Ящик: ${mailboxLabel(d.mailbox)}`,
    `Кому: ${d.to}`,
    `Получатель: ${recipientLabel(d)}`,
    `Тема: ${d.subject}`,
    "────────",
    d.body,
    "────────",
    `Хэш: ${d.contentHash.slice(0, 12)}`,
  ];
  if (acks.includes("external")) {
    lines.push("⚠️ Адрес не принадлежит клиенту заказа. Нужно отдельное подтверждение.");
  }
  if (acks.includes("default_mailbox")) {
    lines.push("⚠️ Письмо уйдёт с личного ящика. Нужно отдельное подтверждение.");
  }
  if (!mailEnabled) {
    lines.push("ℹ️ Отправка выключена (OWNER_MAIL_ENABLED=false): черновик можно посмотреть, но не отправить.");
  }

  const kb = new InlineKeyboard();
  if (acks.includes("external")) kb.text({ text: "⚠️ Подтверждаю сторонний адрес", style: "danger" }, `om:xa:${d.id}`).row();
  if (acks.includes("default_mailbox")) kb.text({ text: "⚠️ Подтверждаю личный Gmail", style: "danger" }, `om:ga:${d.id}`).row();
  if (!acks.length) kb.text({ text: "📨 Отправить", style: "primary" }, `om:s:${d.id}`).row();
  kb.text(d.mailbox === "kiniks" ? "Ящик: Gmail (личный)" : "Ящик: kiniks", `om:${d.mailbox === "kiniks" ? "g" : "k"}:${d.id}`);
  kb.text("Отмена", `om:c:${d.id}`);
  return { text: lines.join("\n"), keyboard: kb };
}

export type DraftSpec = {
  ownerId: string;
  mailbox: MailboxId;
  subject: string;
  text: string;
} & (
  | { target: "order"; orderKind: string; orderId: string }
  | { target: "external"; to: string }
);

/** Resolves the recipient on the site, validates against policy and stores the draft. */
export async function createMailDraft(
  spec: DraftSpec,
  deps: OwnerMailDeps
): Promise<{ ok: true; draft: MailDraft } | { ok: false; error: string }> {
  let to: string;
  if (spec.target === "order") {
    try {
      to = await deps.recipient(spec.ownerId, spec.orderKind, spec.orderId);
    } catch (err) {
      return { ok: false, error: ownerApiErrorText(err) };
    }
  } else {
    to = spec.to.trim().toLowerCase();
  }
  const subject = spec.subject.trim();
  const body = composeMailBody(spec.text);
  const refusal = checkMailRequest(
    { mailbox: spec.mailbox, to, subject, body },
    { ...deps.policy(), enabled: true }
  );
  if (refusal) return { ok: false, error: refusalTextRu(refusal) };
  const draft = buildDraft({
    ownerId: spec.ownerId,
    mailbox: spec.mailbox,
    to,
    recipientKind: spec.target === "order" ? "customer" : "external",
    orderKind: spec.target === "order" ? spec.orderKind : undefined,
    orderId: spec.target === "order" ? spec.orderId : undefined,
    subject,
    body,
    now: deps.now(),
  });
  await deps.store.create(draft);
  return { ok: true, draft };
}

function templatePicker(kind: MailOrderKind, orderId: string): { text: string; keyboard: InlineKeyboard } | null {
  const code = kindCode(kind);
  if (!code) return null;
  const kb = new InlineKeyboard();
  for (const [id, t] of Object.entries(MAIL_TEMPLATES)) {
    const data = cbData(`om:t:${id}:${code}:${orderId}`);
    if (!data) return null;
    kb.text(t.label, data).row();
  }
  kb.text("Отмена", "oa_cancel");
  return {
    text: `✉️ Письмо клиенту заказа …${shortRef(orderId, 8)}\nВыбери шаблон. Свой текст: /mail ${kind} ${orderId} <текст>`,
    keyboard: kb,
  };
}

export function orderMailButtonData(kind: string, orderId: string): string | null {
  const code = kindCode(kind);
  if (!code || !ORDER_ID_RE.test(orderId)) return null;
  return cbData(`om:n:${code}:${orderId}`);
}

export async function handleMailCommand(ctx: Context, ownerId: string, deps: OwnerMailDeps): Promise<void> {
  const cmd = parseMailArgs(ctx.match?.toString() ?? "");
  if (cmd.kind === "help" || cmd.kind === "invalid") {
    await ctx.reply(MAIL_USAGE);
    return;
  }
  if (!deps.assistantEnabled) {
    await ctx.reply("Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).");
    return;
  }
  if (cmd.kind === "order" && !cmd.text) {
    const picker = templatePicker(cmd.orderKind, cmd.orderId);
    if (!picker) {
      await ctx.reply("Слишком длинный id для кнопок. Добавь текст письма: /mail <вид> <id> <текст>");
      return;
    }
    await ctx.reply(picker.text, { reply_markup: picker.keyboard });
    return;
  }
  const spec: DraftSpec =
    cmd.kind === "order"
      ? {
          ownerId,
          mailbox: cmd.mailbox,
          subject: cmd.subject ?? "A message from Symbolic Pleasures",
          text: cmd.text,
          target: "order",
          orderKind: cmd.orderKind,
          orderId: cmd.orderId,
        }
      : {
          ownerId,
          mailbox: cmd.mailbox,
          subject: cmd.subject ?? "A message from Symbolic Pleasures",
          text: cmd.text,
          target: "external",
          to: cmd.to,
        };
  const res = await createMailDraft(spec, deps);
  if (!res.ok) {
    await ctx.reply(res.error);
    return;
  }
  const card = renderDraftCard(res.draft, deps.mailEnabled());
  await ctx.reply(card.text, { reply_markup: card.keyboard });
}

function confirmPrompt(d: MailDraft): string {
  return [
    "⚠️ Подтвердить отправку письма?",
    `Ящик: ${mailboxLabel(d.mailbox)}`,
    `Кому: ${d.to}`,
    `Тема: ${d.subject}`,
    "────────",
    d.body,
    "────────",
    `Хэш: ${d.contentHash.slice(0, 12)}`,
  ].join("\n");
}

function apiErrorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    if (err.code === "recipient_mismatch") return "Адрес клиента изменился на сайте. Создай черновик заново.";
    if (err.kind === "rate_limited") return refusalTextRu("rate_limited");
  }
  return ownerApiErrorText(err);
}

async function reportResult(
  deps: OwnerMailDeps,
  ownerId: string,
  draftId: string,
  outcome: "sent" | "failed",
  code?: string
): Promise<boolean> {
  try {
    await deps.mailResult(ownerId, draftId, outcome, code);
    return true;
  } catch (err) {
    console.warn("[ownerMail] result report failed", redactSecrets(err));
    return false;
  }
}

function sendPayload(d: MailDraft): IssueActionInput {
  const payload: Record<string, unknown> = {
    mailbox: d.mailbox,
    to: d.to,
    content_hash: d.contentHash,
    recipient_kind: d.recipientKind,
  };
  if (d.recipientKind === "customer") {
    payload.order_kind = d.orderKind;
    payload.order_id = d.orderId;
  } else {
    payload.external_confirmed = d.externalAck;
  }
  if (d.mailbox === "default") payload.default_mailbox_ack = d.defaultAck;
  return { action: "mail.send", object_type: "mail_draft", object_id: d.id, payload };
}

async function showCard(ctx: Context, draft: MailDraft, deps: OwnerMailDeps): Promise<void> {
  const card = renderDraftCard(draft, deps.mailEnabled());
  await safeEditCard(ctx, card.text, card.keyboard);
}

async function startSend(ctx: Context, ownerId: string, id: string, deps: OwnerMailDeps): Promise<void> {
  const d = await deps.store.get(id, ownerId);
  if (!d || d.status !== "draft" || d.expiresAt <= deps.now()) {
    await safeAnswerCallback(ctx, { text: "Черновик недоступен или устарел.", show_alert: true });
    return;
  }
  if (!draftIntact(d)) {
    await deps.store.cancel(d.id, ownerId);
    await safeAnswerCallback(ctx, { text: "Содержимое черновика не совпадает с хэшем. Отменён.", show_alert: true });
    await safeEditCard(ctx, "✖️ Черновик заблокирован: содержимое не совпало с хэшем.", EMPTY_KEYBOARD);
    return;
  }
  if (pendingAcks(d).length) {
    await safeAnswerCallback(ctx, { text: "Сначала нужны подтверждения.", show_alert: true });
    await showCard(ctx, d, deps);
    return;
  }
  if (!deps.mailEnabled()) {
    await safeAnswerCallback(ctx, { text: refusalTextRu("disabled"), show_alert: true });
    return;
  }
  const refusal: MailRefusal | null = checkMailRequest(d, deps.policy());
  if (refusal) {
    await safeAnswerCallback(ctx, { text: refusalTextRu(refusal), show_alert: true });
    return;
  }
  if (!deps.configured(d.mailbox)) {
    await safeAnswerCallback(ctx, { text: refusalTextRu("mailbox_not_configured"), show_alert: true });
    return;
  }
  const issued = await deps.issue(ownerId, sendPayload(d));
  const stepRes = await deps.step(ownerId, issued.token);
  if (!stepRes.needs_confirm || !stepRes.confirm_token) {
    throw new Error("expected 2-step confirmation for mail.send");
  }
  const data = cbData(`om2:${d.id}:${stepRes.confirm_token}`);
  if (!data) throw new Error("confirm callback exceeds telegram limit");
  const kb = new InlineKeyboard().text("🔴 Да, отправить", data).text("Назад", `om:b:${d.id}`);
  await safeAnswerCallback(ctx, { text: "Требуется подтверждение" });
  await safeEditCard(ctx, confirmPrompt(d), kb);
}

async function confirmSend(
  ctx: Context,
  ownerId: string,
  draftId: string,
  token: string,
  cbId: string,
  deps: OwnerMailDeps
): Promise<void> {
  if (!deps.mailEnabled()) {
    await safeAnswerCallback(ctx, { text: refusalTextRu("disabled"), show_alert: true });
    return;
  }
  const d = await deps.store.get(draftId, ownerId);
  if (!d || d.status !== "draft") {
    await safeAnswerCallback(ctx, { text: "Черновик недоступен или уже обработан.", show_alert: true });
    return;
  }

  const exec = await deps.execute(ownerId, token, `tgexec:${cbId}`);
  if (exec.idempotent_replay || !exec.executed) {
    await safeAnswerCallback(ctx, { text: "Это подтверждение уже использовано. Письмо не отправлено повторно.", show_alert: true });
    return;
  }

  const block = async (code: string, text: string): Promise<void> => {
    if (exec.action === "mail.send" && /^[A-Za-z0-9_-]{8,64}$/.test(exec.object_id)) {
      await reportResult(deps, ownerId, exec.object_id, "failed", code);
    }
    if (exec.object_id === d.id) await deps.store.finish(d.id, "failed", { errorCode: code });
    await safeAnswerCallback(ctx, { text, show_alert: true });
    await safeEditCard(ctx, `🚫 ${text}`, EMPTY_KEYBOARD);
  };

  const authorizedHash = typeof exec.preview?.content_hash === "string" ? exec.preview.content_hash : "";
  const authorizedMailbox = typeof exec.preview?.mailbox === "string" ? exec.preview.mailbox : "";
  if (
    exec.action !== "mail.send" ||
    exec.object_id !== d.id ||
    !authorizedHash ||
    authorizedHash !== d.contentHash ||
    authorizedMailbox !== d.mailbox ||
    !draftIntact(d)
  ) {
    await block("hash_mismatch", "Письмо заблокировано: содержимое не совпало с подтверждённым.");
    return;
  }

  const claimed = await deps.store.claimForSend(d.id, ownerId, deps.now());
  if (!claimed) {
    await block("draft_unavailable", "Черновик уже обработан или истёк. Письмо не отправлено.");
    return;
  }

  const result = await deps.send({ mailbox: claimed.mailbox, to: claimed.to, subject: claimed.subject, body: claimed.body });
  if (!result.ok) {
    const code = result.error === "send_failed" ? (result.detail ?? classifySendError("")) : result.error;
    await deps.store.finish(claimed.id, "failed", { errorCode: code });
    await reportResult(deps, ownerId, claimed.id, "failed", code);
    const text = refusalTextRu(result.error);
    await safeAnswerCallback(ctx, { text, show_alert: true });
    await safeEditCard(ctx, `🚫 ${text}`, EMPTY_KEYBOARD);
    return;
  }
  await deps.store.finish(claimed.id, "sent", { providerMessageId: result.messageId });
  const reported = await reportResult(deps, ownerId, claimed.id, "sent");
  await safeAnswerCallback(ctx, { text: "Отправлено" });
  await safeEditCard(
    ctx,
    `✅ Письмо отправлено (${mailboxLabel(claimed.mailbox)} → ${maskEmail(claimed.to)})${
      reported ? "" : "\n⚠️ Не удалось записать результат в аудит сайта."
    }`,
    EMPTY_KEYBOARD
  );
}

/** Returns true when the callback belongs to the mail flow (handled or rejected here). */
export async function handleMailCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerMailDeps
): Promise<boolean> {
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data.startsWith("om:") && !data.startsWith("om2:")) return false;
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return true;
  if (!deps.assistantEnabled) {
    await safeAnswerCallback(ctx, { text: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).", show_alert: true });
    return true;
  }
  const ownerId = String(ctx.from!.id);
  const cbId = ctx.callbackQuery?.id || `${deps.now()}`;

  try {
    if (data.startsWith("om2:")) {
      const rest = data.slice(4);
      const sep = rest.indexOf(":");
      if (sep < 1) return true;
      await confirmSend(ctx, ownerId, rest.slice(0, sep), rest.slice(sep + 1), cbId, deps);
      return true;
    }

    const [, op, ...parts] = data.split(":");
    if (op === "n" || op === "t") {
      const tplId = op === "t" ? parts.shift() ?? "" : "";
      const kind = kindFromCode(parts[0] ?? "");
      const orderId = parts.slice(1).join(":");
      if (!kind || !ORDER_ID_RE.test(orderId) || (op === "t" && !isTemplateId(tplId))) {
        await safeAnswerCallback(ctx, { text: "Некорректная кнопка.", show_alert: true });
        return true;
      }
      if (op === "n") {
        const picker = templatePicker(kind, orderId);
        await safeAnswerCallback(ctx);
        if (picker) await safeEditCard(ctx, picker.text, picker.keyboard);
        return true;
      }
      const tpl = templateContent(tplId as MailTemplateId, orderId);
      const res = await createMailDraft(
        { ownerId, mailbox: OWNER_MAIL_DEFAULT_MAILBOX, subject: tpl.subject, text: tpl.text, target: "order", orderKind: kind, orderId },
        deps
      );
      if (!res.ok) {
        await safeAnswerCallback(ctx, { text: res.error, show_alert: true });
        return true;
      }
      await safeAnswerCallback(ctx);
      await showCard(ctx, res.draft, deps);
      return true;
    }

    const id = parts[0] ?? "";
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      await safeAnswerCallback(ctx, { text: "Некорректная кнопка.", show_alert: true });
      return true;
    }
    switch (op) {
      case "xa":
      case "ga": {
        const updated = await deps.store.ack(id, ownerId, op === "xa" ? "external" : "default_mailbox");
        await safeAnswerCallback(ctx, updated ? { text: "Подтверждено" } : { text: "Черновик недоступен.", show_alert: true });
        if (updated) await showCard(ctx, updated, deps);
        return true;
      }
      case "g":
      case "k": {
        const updated = await deps.store.setMailbox(id, ownerId, op === "g" ? "default" : "kiniks");
        await safeAnswerCallback(ctx, updated ? undefined : { text: "Черновик недоступен.", show_alert: true });
        if (updated) await showCard(ctx, updated, deps);
        return true;
      }
      case "b": {
        const d = await deps.store.get(id, ownerId);
        await safeAnswerCallback(ctx, d && d.status === "draft" ? undefined : { text: "Черновик недоступен.", show_alert: true });
        if (d && d.status === "draft") await showCard(ctx, d, deps);
        return true;
      }
      case "c": {
        const ok = await deps.store.cancel(id, ownerId);
        await safeAnswerCallback(ctx, { text: ok ? "Отменено" : "Черновик недоступен." });
        if (ok) await safeEditCard(ctx, "✖️ Черновик письма отменён", EMPTY_KEYBOARD);
        return true;
      }
      case "s":
        await startSend(ctx, ownerId, id, deps);
        return true;
      default:
        await safeAnswerCallback(ctx, { text: "Неизвестная кнопка.", show_alert: true });
        return true;
    }
  } catch (err) {
    console.warn("[ownerMail] callback failed", redactSecrets(err));
    await safeAnswerCallback(ctx, { text: apiErrorText(err), show_alert: true });
    return true;
  }
}
