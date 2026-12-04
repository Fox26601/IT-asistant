import { InlineKeyboard, type Context } from "grammy";
import { config } from "../config/env.js";
import { OWNER_MAIL_DEFAULT_MAILBOX, refusalTextRu } from "../mail/ownerMailGovernance.js";
import { redactSecrets } from "../shared/security/redact.js";
import { EMPTY_KEYBOARD, safeAnswerCallback, safeEditCard } from "./actionCallbacks.js";
import { buildSupportView } from "./cardsView.js";
import { replyHtmlCard } from "./cardsCallbacks.js";
import { createMailDraft, renderDraftCard, type OwnerMailDeps } from "./mailFlow.js";
import {
  OwnerApiError,
  executeOwnerAction,
  fetchSupportSummary,
  fetchSupportThread,
  issueOwnerAction,
  ownerApiErrorText,
  stepOwnerAction,
  type ExecuteActionResult,
  type IssueActionInput,
  type IssueActionResult,
  type StepActionResult,
  type SupportSummary,
  type SupportThreadDetail,
} from "./ownerApi.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import {
  REPLY_MAX_CHARS,
  buildReplyDraft,
  chatReplyText,
  formatSupportSummary,
  makeReplyGenerator,
  pgReplyDraftStore,
  replyIntact,
  type ReplyDraft,
  type ReplyDraftStore,
  type ReplyGenerator,
} from "./supportDrafts.js";
import { safeText, shortRef } from "./textSafety.js";

export type OwnerSupportDeps = {
  assistantEnabled: boolean;
  mailEnabled(): boolean;
  summary(ownerId: string): Promise<SupportSummary>;
  thread(ownerId: string, threadId: string): Promise<SupportThreadDetail>;
  store: ReplyDraftStore;
  generate: ReplyGenerator;
  issue(ownerId: string, input: IssueActionInput): Promise<IssueActionResult>;
  step(ownerId: string, token: string, idempotencyKey?: string): Promise<StepActionResult>;
  execute(ownerId: string, token: string, idempotencyKey?: string): Promise<ExecuteActionResult>;
  mail: OwnerMailDeps;
  now(): number;
};

export function defaultOwnerSupportDeps(mail: OwnerMailDeps): OwnerSupportDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    mailEnabled: () => config.ownerMailEnabled,
    summary: (id) => fetchSupportSummary(id),
    thread: (id, threadId) => fetchSupportThread(id, threadId),
    store: pgReplyDraftStore,
    generate: makeReplyGenerator(),
    issue: (id, input) => issueOwnerAction(id, input),
    step: (id, tok, idem) => stepOwnerAction(id, tok, idem),
    execute: (id, tok, idem) => executeOwnerAction(id, tok, idem),
    mail,
    now: () => Date.now(),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const EMAIL_SUBJECT = "Re: your message to Symbolic Pleasures";

export async function handleSupportCommand(ctx: Context, ownerId: string, deps: OwnerSupportDeps): Promise<void> {
  const summary = await deps.summary(ownerId);
  await replyHtmlCard(
    ctx,
    buildSupportView({
      summary,
      page: 0,
      publicBaseUrl: config.publicBaseUrl,
    })
  );
}

export function formatReplyCard(d: ReplyDraft, customer: string, mailEnabled: boolean): { text: string; keyboard: InlineKeyboard } {
  const source = d.source === "ai" ? "ИИ" : d.source === "owner" ? "вручную" : "шаблон (ИИ недоступен)";
  const lines = [
    `💬 Черновик ответа · #${shortRef(d.threadId, 8)} · ${safeText(customer, 40)}`,
    `Источник: ${source}`,
    "────────",
    chatReplyText(d.body),
    "────────",
    `Хэш: ${d.contentHash.slice(0, 12)}`,
  ];
  if (!mailEnabled) lines.push("ℹ️ Отправка выключена (OWNER_MAIL_ENABLED=false): черновик можно посмотреть, но не отправить.");
  const kb = new InlineKeyboard()
    .text({ text: "💬 Отправить в чат", style: "primary" }, `os:c:${d.id}`)
    .row()
    .text("✉️ По email", `os:e:${d.id}`)
    .row();
  if (d.source !== "owner") kb.text("🔄 Заново", `os:r:${d.id}`);
  kb.text("Отмена", `os:x:${d.id}`);
  return { text: lines.join("\n"), keyboard: kb };
}

export async function createDraftForThread(
  ownerId: string,
  threadId: string,
  deps: OwnerSupportDeps,
  manualBody?: string
): Promise<{ draft: ReplyDraft; customer: string } | null> {
  const thread = await deps.thread(ownerId, threadId);
  let body: string;
  let source: ReplyDraft["source"];
  if (manualBody !== undefined) {
    body = manualBody.replace(/\r\n?/g, "\n").trim();
    source = "owner";
    if (!body || body.length > REPLY_MAX_CHARS) return null;
  } else {
    const gen = await deps.generate(thread);
    body = gen.body;
    source = gen.source;
  }
  const draft = buildReplyDraft({ ownerId, threadId, body, source, now: deps.now() });
  await deps.store.create(draft);
  return { draft, customer: thread.customer };
}

/** /reply <ref> <text>: owner-written reply for a thread listed in the current summary. */
export async function handleReplyCommand(ctx: Context, ownerId: string, deps: OwnerSupportDeps): Promise<void> {
  if (!deps.assistantEnabled) {
    await ctx.reply("Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).");
    return;
  }
  const raw = (ctx.match?.toString() ?? "").trim();
  const m = /^#?([A-Za-z0-9-]{6,36})\s+([\s\S]+)$/.exec(raw);
  if (!m) {
    await ctx.reply("Использование: /reply <#ref из /support> <текст ответа>");
    return;
  }
  const ref = m[1].toLowerCase();
  const summary = await deps.summary(ownerId);
  const matches = summary.threads.filter((t) => UUID_RE.test(t.thread_id) && t.thread_id.toLowerCase().endsWith(ref));
  if (matches.length !== 1) {
    await ctx.reply(matches.length ? "Реф неоднозначный. Укажи больше символов." : "Чат с таким рефом не найден в /support.");
    return;
  }
  const made = await createDraftForThread(ownerId, matches[0].thread_id, deps, m[2]);
  if (!made) {
    await ctx.reply(`Текст пустой или длиннее ${REPLY_MAX_CHARS} символов.`);
    return;
  }
  const card = formatReplyCard(made.draft, made.customer, deps.mailEnabled());
  await ctx.reply(card.text, { reply_markup: card.keyboard });
}

async function startChatSend(ctx: Context, ownerId: string, id: string, deps: OwnerSupportDeps): Promise<void> {
  const d = await deps.store.get(id, ownerId);
  if (!d || d.status !== "draft" || d.expiresAt <= deps.now()) {
    await safeAnswerCallback(ctx, { text: "Черновик недоступен или устарел.", show_alert: true });
    return;
  }
  if (!replyIntact(d)) {
    await safeAnswerCallback(ctx, { text: "Содержимое черновика не совпадает с хэшем.", show_alert: true });
    return;
  }
  if (!deps.mailEnabled()) {
    await safeAnswerCallback(ctx, { text: refusalTextRu("disabled"), show_alert: true });
    return;
  }
  const issued = await deps.issue(ownerId, {
    action: "support.reply_chat",
    object_type: "support_thread",
    object_id: d.threadId,
    payload: { body: chatReplyText(d.body) },
  });
  const stepRes = await deps.step(ownerId, issued.token);
  if (!stepRes.needs_confirm || !stepRes.confirm_token) {
    throw new Error("expected 2-step confirmation for support.reply_chat");
  }
  const data = `os2:${d.id}:${stepRes.confirm_token}`;
  if (Buffer.byteLength(data, "utf8") > 64) throw new Error("confirm callback exceeds telegram limit");
  const kb = new InlineKeyboard().text("🔴 Да, отправить в чат", data).text("Назад", `os:b:${d.id}`);
  const text = [
    `⚠️ Отправить клиенту в чат? · #${shortRef(d.threadId, 8)}`,
    "────────",
    chatReplyText(d.body),
    "────────",
    `Хэш: ${d.contentHash.slice(0, 12)}`,
  ].join("\n");
  await safeAnswerCallback(ctx, { text: "Требуется подтверждение" });
  await safeEditCard(ctx, text, kb);
}

async function confirmChatSend(
  ctx: Context,
  ownerId: string,
  draftId: string,
  token: string,
  cbId: string,
  deps: OwnerSupportDeps
): Promise<void> {
  if (!deps.mailEnabled()) {
    await safeAnswerCallback(ctx, { text: refusalTextRu("disabled"), show_alert: true });
    return;
  }
  const claimed = await deps.store.claim(draftId, ownerId, deps.now());
  if (!claimed) {
    await safeAnswerCallback(ctx, { text: "Черновик недоступен или уже обработан.", show_alert: true });
    return;
  }
  let exec: ExecuteActionResult;
  try {
    exec = await deps.execute(ownerId, token, `tgexec:${cbId}`);
  } catch (err) {
    await deps.store.setStatus(claimed.id, "sending", "draft");
    throw err;
  }
  if (exec.idempotent_replay || !exec.executed) {
    await deps.store.setStatus(claimed.id, "sending", "sent_chat");
    await safeAnswerCallback(ctx, { text: "Это подтверждение уже использовано. Сообщение не отправлено повторно.", show_alert: true });
    return;
  }
  if (exec.action !== "support.reply_chat" || exec.object_id !== claimed.threadId) {
    await deps.store.setStatus(claimed.id, "sending", "cancelled");
    await safeAnswerCallback(ctx, { text: "Подтверждение не относится к этому черновику.", show_alert: true });
    return;
  }
  await deps.store.setStatus(claimed.id, "sending", "sent_chat");
  await safeAnswerCallback(ctx, { text: "Отправлено" });
  await safeEditCard(ctx, `✅ Ответ отправлен клиенту в чат · #${shortRef(claimed.threadId, 8)}`, EMPTY_KEYBOARD);
}

async function toEmail(ctx: Context, ownerId: string, id: string, deps: OwnerSupportDeps): Promise<void> {
  const d = await deps.store.get(id, ownerId);
  if (!d || d.status !== "draft" || d.expiresAt <= deps.now()) {
    await safeAnswerCallback(ctx, { text: "Черновик недоступен или устарел.", show_alert: true });
    return;
  }
  const res = await createMailDraft(
    {
      ownerId,
      mailbox: OWNER_MAIL_DEFAULT_MAILBOX,
      subject: EMAIL_SUBJECT,
      text: d.body,
      target: "order",
      orderKind: "support",
      orderId: d.threadId,
    },
    deps.mail
  );
  if (!res.ok) {
    await safeAnswerCallback(ctx, { text: res.error, show_alert: true });
    return;
  }
  await deps.store.setStatus(d.id, "draft", "converted_mail");
  const card = renderDraftCard(res.draft, deps.mail.mailEnabled());
  await safeAnswerCallback(ctx);
  await safeEditCard(ctx, card.text, card.keyboard);
}

/** Returns true when the callback belongs to the support flow. */
export async function handleSupportCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerSupportDeps
): Promise<boolean> {
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data.startsWith("os:") && !data.startsWith("os2:")) return false;
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return true;
  if (!deps.assistantEnabled) {
    await safeAnswerCallback(ctx, { text: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).", show_alert: true });
    return true;
  }
  const ownerId = String(ctx.from!.id);
  const cbId = ctx.callbackQuery?.id || `${deps.now()}`;

  try {
    if (data.startsWith("os2:")) {
      const rest = data.slice(4);
      const sep = rest.indexOf(":");
      if (sep < 1 || !ID_RE.test(rest.slice(0, sep))) return true;
      await confirmChatSend(ctx, ownerId, rest.slice(0, sep), rest.slice(sep + 1), cbId, deps);
      return true;
    }
    const [, op, id = ""] = data.split(":");
    if (op === "d") {
      if (!UUID_RE.test(id)) {
        await safeAnswerCallback(ctx, { text: "Некорректная кнопка.", show_alert: true });
        return true;
      }
      await safeAnswerCallback(ctx, { text: "Готовлю черновик…" });
      const made = await createDraftForThread(ownerId, id, deps);
      if (made) {
        const card = formatReplyCard(made.draft, made.customer, deps.mailEnabled());
        await ctx.reply(card.text, { reply_markup: card.keyboard });
      }
      return true;
    }
    if (!ID_RE.test(id)) {
      await safeAnswerCallback(ctx, { text: "Некорректная кнопка.", show_alert: true });
      return true;
    }
    switch (op) {
      case "c":
        await startChatSend(ctx, ownerId, id, deps);
        return true;
      case "e":
        await toEmail(ctx, ownerId, id, deps);
        return true;
      case "b":
      case "r": {
        const d = await deps.store.get(id, ownerId);
        if (!d || d.status !== "draft") {
          await safeAnswerCallback(ctx, { text: "Черновик недоступен.", show_alert: true });
          return true;
        }
        let draft = d;
        let customer = "";
        if (op === "r") {
          if (d.source === "owner") {
            await safeAnswerCallback(ctx, { text: "Ручной текст не перегенерируется.", show_alert: true });
            return true;
          }
          await deps.store.setStatus(d.id, "draft", "cancelled");
          const made = await createDraftForThread(ownerId, d.threadId, deps);
          if (!made) return true;
          draft = made.draft;
          customer = made.customer;
        } else {
          customer = (await deps.thread(ownerId, d.threadId)).customer;
        }
        const card = formatReplyCard(draft, customer, deps.mailEnabled());
        await safeAnswerCallback(ctx);
        await safeEditCard(ctx, card.text, card.keyboard);
        return true;
      }
      case "x": {
        const ok = await deps.store.setStatus(id, "draft", "cancelled");
        await safeAnswerCallback(ctx, { text: ok ? "Отменено" : "Черновик недоступен." });
        if (ok) await safeEditCard(ctx, "✖️ Черновик ответа отменён", EMPTY_KEYBOARD);
        return true;
      }
      default:
        await safeAnswerCallback(ctx, { text: "Неизвестная кнопка.", show_alert: true });
        return true;
    }
  } catch (err) {
    console.warn("[ownerSupport] callback failed", redactSecrets(err));
    const text =
      err instanceof OwnerApiError && err.kind === "rate_limited" && err.status !== 0
        ? "Слишком много запросов. Повтори позже."
        : ownerApiErrorText(err);
    await safeAnswerCallback(ctx, { text, show_alert: true });
    return true;
  }
}
