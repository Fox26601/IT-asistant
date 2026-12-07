import { InlineKeyboard, type Context } from "grammy";
import { config } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { redactSecrets } from "../shared/security/redact.js";
import { EMPTY_KEYBOARD, safeAnswerCallback, safeEditCard } from "./actionCallbacks.js";
import { replyHtmlCard } from "./cardsCallbacks.js";
import {
  pgAiFlowStore,
  startFlow,
  type AiFlowStore,
} from "./aiFlowState.js";
import {
  bindCb,
  parseCbData,
  pgAiCbStore,
  type AiCbStore,
} from "./aiOpaqueTokens.js";
import {
  escShortId,
  fetchAiAudit,
  fetchAiEscalationDetail,
  fetchAiEscalations,
  fetchAiSettings,
  isMoneyOrLegalTopic,
  ownerApiErrorText,
  runAiAction,
  type AiEscalation,
  type AiGlobalSettings,
  type AiOwnerApiDeps,
} from "./aiOwnerApi.js";
import {
  buildEscalationCard,
  formatAuditBlock,
  formatDismissReasonsKeyboard,
  formatSnoozeKeyboard,
  minutesUntilMorningJerusalem,
  type EscalationFilter,
  type EscalationSort,
} from "./escalationCards.js";
import {
  fillTemplate,
  formatTemplatesCard,
  listTemplates,
} from "./escalationTemplates.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import { escapeHtml, htmlQuote, safeText, shortRef } from "./textSafety.js";
import { LINK_PREVIEW_OFF } from "./textSafety.js";

export type OwnerAiEscDeps = {
  assistantEnabled: boolean;
  cbStore: AiCbStore;
  flowStore: AiFlowStore;
  list(ownerId: string): Promise<AiEscalation[]>;
  detail(ownerId: string, id: string): Promise<AiEscalation>;
  settings(ownerId: string): Promise<{ global: AiGlobalSettings; settings: Record<string, unknown> }>;
  audit(
    ownerId: string,
    q: { escalation_id?: string; rule_id?: string; limit?: number }
  ): Promise<{ audit: import("./aiOwnerApi.js").AiAuditEntry[]; rule_hits: unknown[] }>;
  runAction: typeof runAiAction;
  checkRateLimit?(ownerId: string): Promise<boolean>;
  publicBaseUrl?: string;
  apiDeps?: AiOwnerApiDeps;
};

export function defaultOwnerAiEscDeps(): OwnerAiEscDeps {
  return {
    assistantEnabled: config.ownerAssistantEnabled,
    cbStore: pgAiCbStore,
    flowStore: pgAiFlowStore,
    list: async (id) => (await fetchAiEscalations(id, { limit: 40 })).items,
    detail: (id, escId) => fetchAiEscalationDetail(id, escId),
    settings: (id) => fetchAiSettings(id),
    audit: (id, q) => fetchAiAudit(id, q),
    runAction: (ownerId, action, payload, opts) => runAiAction(ownerId, action, payload, opts),
    checkRateLimit: config.databaseUrl
      ? (id) => checkOwnerRateLimit(`tg_ai:${id}`, 40, 60)
      : undefined,
    publicBaseUrl: config.publicBaseUrl,
  };
}

function asFilter(v: unknown): EscalationFilter {
  return v === "mine" || v === "snoozed" || v === "waiting_ai" || v === "all" || v === "open"
    ? v
    : "open";
}

function asSort(v: unknown): EscalationSort {
  return v === "oldest" || v === "hot" || v === "sla" || v === "newest" ? v : "newest";
}

async function binder(deps: OwnerAiEscDeps, ownerId: string) {
  return async (payload: Record<string, unknown>) => {
    const { data } = await bindCb(deps.cbStore, { kind: "esc", ownerId, payload });
    return data;
  };
}

async function showQueue(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiEscDeps,
  opts: { filter?: EscalationFilter; sort?: EscalationSort; page?: number; moreOpen?: boolean; escId?: string } = {}
): Promise<void> {
  const items = await deps.list(ownerId);
  let page = opts.page ?? 0;
  if (opts.escId) {
    const idx = items.findIndex((e) => e.id === opts.escId);
    if (idx >= 0) page = idx;
  }
  const card = await buildEscalationCard({
    items,
    page,
    filter: opts.filter ?? "open",
    sort: opts.sort ?? "newest",
    ownerId,
    bind: await binder(deps, ownerId),
    publicBaseUrl: deps.publicBaseUrl,
    moreOpen: opts.moreOpen,
  });
  if (ctx.callbackQuery) {
    await safeEditCard(ctx, card.text, card.replyMarkup);
  } else {
    await replyHtmlCard(ctx, card);
  }
}

export async function handleEscalationsCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiEscDeps
): Promise<void> {
  await showQueue(ctx, ownerId, deps, { filter: "open", page: 0 });
}

export async function handleEscalationCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiEscDeps
): Promise<void> {
  const raw = (ctx.match?.toString() ?? "").trim();
  if (!raw) {
    await ctx.reply("Использование: /escalation <id|ESC-xxxx>");
    return;
  }
  const needle = raw.replace(/^ESC-/i, "").toLowerCase();
  try {
    if (/^[0-9a-f-]{36}$/i.test(raw)) {
      const esc = await deps.detail(ownerId, raw);
      const items = [esc];
      const card = await buildEscalationCard({
        items,
        page: 0,
        filter: "all",
        sort: "newest",
        ownerId,
        bind: await binder(deps, ownerId),
        publicBaseUrl: deps.publicBaseUrl,
      });
      await replyHtmlCard(ctx, card);
      return;
    }
    const items = await deps.list(ownerId);
    const matches = items.filter((e) => e.id.toLowerCase().endsWith(needle) || e.id.toLowerCase().includes(needle));
    if (matches.length !== 1) {
      await ctx.reply(matches.length ? "Реф неоднозначный — укажи больше символов." : "Эскалация не найдена в очереди.");
      return;
    }
    const card = await buildEscalationCard({
      items: matches,
      page: 0,
      filter: "all",
      sort: "newest",
      ownerId,
      bind: await binder(deps, ownerId),
      publicBaseUrl: deps.publicBaseUrl,
    });
    await replyHtmlCard(ctx, card);
  } catch (err) {
    await ctx.reply(ownerApiErrorText(err));
  }
}

export async function handleAiSettingsCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiEscDeps
): Promise<void> {
  const { global, settings } = await deps.settings(ownerId);
  const notify = String(settings.AI_NOTIFY_MODE ?? settings.notify_mode ?? "instant");
  const hot = Number(settings.AI_ESCALATION_HOT_AFTER ?? 3) || 3;
  const sla = Number(settings.AI_ESCALATION_SLA_MINUTES ?? 120) || 120;
  const slaP0 = Number(settings.AI_ESCALATION_SLA_P0_MINUTES ?? 30) || 30;
  const auto = Boolean(global.ai_auto_approve_safe);
  const rules = Boolean(global.ai_rules_engine_enabled);
  const dryDefault = settings.AI_RULES_DRY_RUN_DEFAULT !== false;
  const handoff = settings.AI_HANDOFF_BLOCKS_AI !== false;
  const kill = !Boolean(global.owner_ai_escalation_write_enabled);

  const lines = [
    "<b>⚙️ AI Escalations — настройки</b>",
    `Режим алертов: ${safeText(notify, 24)}`,
    `Hot после: ×${hot}`,
    `SLA: ${sla}м (P0: ${slaP0}м)`,
    `Авто-апрув безопасных: ${auto ? "вкл" : "выкл"}`,
    `Rules engine: ${rules ? "вкл" : "выкл"} · новые→${dryDefault ? "dry-run" : "live"}`,
    `Handoff блокирует AI: ${handoff ? "вкл" : "выкл"}`,
    `Kill-switch записей: ${kill ? "вкл" : "выкл"}`,
    "",
    "<i>TODO(HF): ai.settings.patch ещё не в PR #111 — кнопки показывают текущее состояние; мутации появятся после API.</i>",
  ];

  const bind = await binder(deps, ownerId);
  const kb = new InlineKeyboard()
    .text("🔔 Режим алертов", await bind({ a: "settings_info", k: "notify" }))
    .text("🔥 Hot", await bind({ a: "settings_info", k: "hot" }))
    .row()
    .text("⏱ SLA", await bind({ a: "settings_info", k: "sla" }))
    .text("🤖 Авто-апрув", await bind({ a: "settings_info", k: "auto" }))
    .row()
    .text("📋 Правила", "or:home")
    .text("🧪 Dry-run default", await bind({ a: "settings_info", k: "dry" }))
    .row()
    .text("👤 Handoff", await bind({ a: "settings_info", k: "handoff" }))
    .text("🛑 Kill-switch", await bind({ a: "settings_info", k: "kill" }))
    .row()
    .text("🧩 Шаблоны", await bind({ a: "templates" }))
    .text("🔄 Обновить", await bind({ a: "settings_refresh" }))
    .row()
    .text("🏠", "ov:home");

  await replyHtmlCard(ctx, { text: lines.join("\n"), replyMarkup: kb });
}

export async function handleAiAuditCommand(
  ctx: Context,
  ownerId: string,
  deps: OwnerAiEscDeps
): Promise<void> {
  const raw = (ctx.match?.toString() ?? "").trim();
  const q: { escalation_id?: string; rule_id?: string; limit?: number } = { limit: 40 };
  if (/^ESC-/i.test(raw) || /^[0-9a-f-]{36}$/i.test(raw)) {
    q.escalation_id = raw.replace(/^ESC-/i, "");
    // try resolve short → full from queue
    if (!/^[0-9a-f-]{36}$/i.test(q.escalation_id)) {
      const items = await deps.list(ownerId);
      const m = items.find((e) => e.id.toLowerCase().endsWith(q.escalation_id!.toLowerCase()));
      if (m) q.escalation_id = m.id;
    }
  } else if (/^RULE-/i.test(raw) || raw) {
    q.rule_id = raw.replace(/^RULE-/i, "");
  }
  const { audit } = await deps.audit(ownerId, q);
  const head = q.escalation_id
    ? formatAuditBlock(audit, q.escalation_id)
    : [
        "<b>📜 Аудит AI</b>",
        ...audit.slice(0, 20).map((e) => {
          const t = (e.happened_at || "").slice(11, 16) || "??:??";
          return `• ${t} ${safeText(e.action_name, 40)} · ${safeText(e.target_type, 16)} ${safeText(shortRef(e.target_id), 10)}`;
        }),
      ].join("\n");
  await ctx.reply(head || "Записей нет", { parse_mode: "HTML", link_preview_options: LINK_PREVIEW_OFF });
}

export async function handleAiTemplatesCommand(ctx: Context): Promise<void> {
  const templates = listTemplates();
  await ctx.reply(formatTemplatesCard(templates));
}

async function rateLimited(ownerId: string, deps: OwnerAiEscDeps): Promise<boolean> {
  if (!deps.checkRateLimit) return false;
  try {
    return !(await deps.checkRateLimit(ownerId));
  } catch (err) {
    console.warn("[aiEsc] rate limit check failed", redactSecrets(err));
    return false;
  }
}

async function loadEsc(ownerId: string, id: string, deps: OwnerAiEscDeps): Promise<AiEscalation> {
  try {
    return await deps.detail(ownerId, id);
  } catch {
    const items = await deps.list(ownerId);
    const found = items.find((e) => e.id === id);
    if (!found) throw new Error("not_found");
    return found;
  }
}

export async function handleEscalationCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerAiEscDeps
): Promise<boolean> {
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return false;
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!data) return false;
  if (data === "oe:noop") {
    await safeAnswerCallback(ctx);
    return true;
  }
  if (data === "oe:home") {
    await safeAnswerCallback(ctx);
    await showQueue(ctx, String(ctx.from!.id), deps, { filter: "open", page: 0 });
    return true;
  }
  if (!data.startsWith("oe:")) return false;

  const ownerId = String(ctx.from!.id);
  const parsed = parseCbData(data);
  if (!parsed || parsed.kind !== "esc") {
    await safeAnswerCallback(ctx, { text: "Неизвестная кнопка", show_alert: true });
    return true;
  }

  const token = await deps.cbStore.get(parsed.id, ownerId);
  if (!token) {
    await safeAnswerCallback(ctx, { text: "Кнопка устарела. Обнови очередь.", show_alert: true });
    return true;
  }

  if (!deps.assistantEnabled && !["page", "view", "list", "audit", "settings_info", "settings_refresh", "templates", "copy"].includes(String(token.payload.a))) {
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

  const p = token.payload;
  const action = String(p.a || "");
  const filter = asFilter(p.f);
  const sort = asSort(p.s);
  const page = Number(p.p) || 0;
  const escId = typeof p.id === "string" ? p.id : "";

  try {
    switch (action) {
      case "page":
      case "list":
      case "view":
        await safeAnswerCallback(ctx);
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId: escId || undefined });
        return true;

      case "more":
        await safeAnswerCallback(ctx);
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId, moreOpen: true });
        return true;

      case "approve": {
        const esc = await loadEsc(ownerId, escId, deps);
        if (!esc.proposed_answer) {
          await safeAnswerCallback(ctx, { text: "Нет черновика AI", show_alert: true });
          return true;
        }
        if (isMoneyOrLegalTopic(esc)) {
          await startFlow(deps.flowStore, ownerId, "esc_approve_confirm", {
            id: esc.id,
            answer: esc.proposed_answer,
            f: filter,
            s: sort,
            p: page,
          });
          const bind = await binder(deps, ownerId);
          const kb = new InlineKeyboard()
            .text(
              { text: "🔴 Да, отправить (money/legal)", style: "danger" },
              await bind({ a: "approve_confirm", id: esc.id, f: filter, s: sort, p: page })
            )
            .text("Отмена", await bind({ a: "view", id: esc.id, f: filter, s: sort, p: page }));
          await safeAnswerCallback(ctx, { text: "Нужно подтверждение" });
          await safeEditCard(
            ctx,
            [
              "⚠️ Тема денег/возврата: возвраты не делаем",
              "",
              "Подтвердить отправку черновика AI клиентскому контуру?",
              htmlQuote(escapeHtml(safeText(esc.proposed_answer, 500)), true),
            ].join("\n"),
            kb
          );
          return true;
        }
        await deps.runAction(ownerId, "ai.escalation.approve", {
          escalation_id: esc.id,
          answer_text: esc.proposed_answer,
          reason: "approved",
        });
        await safeAnswerCallback(ctx, { text: "✅ Ответ передан AI" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page: 0 });
        return true;
      }

      case "approve_confirm": {
        const esc = await loadEsc(ownerId, escId, deps);
        const flow = await deps.flowStore.get(ownerId);
        const answer =
          (flow?.kind === "esc_approve_confirm" && typeof flow.payload.answer === "string"
            ? flow.payload.answer
            : esc.proposed_answer) || "";
        if (!answer) {
          await safeAnswerCallback(ctx, { text: "Нет текста", show_alert: true });
          return true;
        }
        await deps.runAction(ownerId, "ai.escalation.approve", {
          escalation_id: esc.id,
          answer_text: answer,
          reason: "approved_money_confirm",
        });
        await deps.flowStore.clear(ownerId);
        await safeAnswerCallback(ctx, { text: "✅ Ответ передан AI" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page: 0 });
        return true;
      }

      case "edit": {
        const esc = await loadEsc(ownerId, escId, deps);
        await startFlow(deps.flowStore, ownerId, "esc_edit", {
          id: esc.id,
          f: filter,
          s: sort,
          p: page,
          proposed: esc.proposed_answer,
        });
        await safeAnswerCallback(ctx, { text: "Жду текст" });
        await ctx.reply(
          [
            "Пришли новый текст ответа одним сообщением.",
            "/cancel — отмена. Черновик AI ниже:",
            "",
            esc.proposed_answer || "(пусто)",
          ].join("\n")
        );
        return true;
      }

      case "edit_send": {
        const flow = await deps.flowStore.get(ownerId);
        const answer = typeof p.answer === "string" ? p.answer : "";
        const hash = typeof p.hash === "string" ? p.hash : "";
        if (!escId || !answer) {
          await safeAnswerCallback(ctx, { text: "Черновик потерян", show_alert: true });
          return true;
        }
        // content hash check (bot-side)
        const { createHash } = await import("node:crypto");
        const expect = createHash("sha256").update(`${escId}|${answer}`, "utf8").digest("hex");
        if (hash && hash !== expect) {
          await safeAnswerCallback(ctx, { text: "Хэш не совпал — начни правку заново", show_alert: true });
          return true;
        }
        const esc = await loadEsc(ownerId, escId, deps);
        const money = isMoneyOrLegalTopic(esc);
        await deps.runAction(
          ownerId,
          "ai.escalation.approve_edit",
          {
            escalation_id: escId,
            answer_text: answer,
            reason: money ? "edited_money_confirm" : "edited",
            content_hash: expect,
          },
          money ? { forceConfirm: true } : undefined
        );
        await deps.flowStore.clear(ownerId);
        await safeAnswerCallback(ctx, { text: "✅ Ответ передан AI" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page: 0 });
        return true;
      }

      case "dismiss_menu": {
        await safeAnswerCallback(ctx);
        const kb = await formatDismissReasonsKeyboard(
          await binder(deps, ownerId),
          escId,
          filter,
          sort,
          page
        );
        await safeEditCard(ctx, "🗑 Причина отклонения:", kb);
        return true;
      }

      case "dismiss": {
        const reasonCode = String(p.reason || "");
        if (reasonCode === "other") {
          await startFlow(deps.flowStore, ownerId, "esc_dismiss_other", {
            id: escId,
            f: filter,
            s: sort,
            p: page,
          });
          await safeAnswerCallback(ctx, { text: "Пришли причину текстом" });
          await ctx.reply("Напиши причину отклонения одним сообщением. /cancel — отмена.");
          return true;
        }
        const esc = await loadEsc(ownerId, escId, deps);
        if (isMoneyOrLegalTopic(esc) && !reasonCode) {
          await safeAnswerCallback(ctx, { text: "Для P0 нужна причина", show_alert: true });
          return true;
        }
        const reasonMap: Record<string, string> = {
          already_in_rules: "already_in_rules",
          irrelevant: "irrelevant",
          spam: "spam",
          need_human: "need_human",
        };
        const reason = reasonMap[reasonCode] || reasonCode || "dismissed";
        if (reasonCode === "need_human") {
          await deps.runAction(ownerId, "ai.escalation.handoff_human", {
            escalation_id: escId,
          });
          await safeAnswerCallback(ctx, { text: "👤 Диалог у вас; AI молчит" });
        } else {
          await deps.runAction(ownerId, "ai.escalation.dismiss", {
            escalation_id: escId,
            reason,
          });
          await safeAnswerCallback(ctx, { text: "🗑 Эскалация отклонена" });
        }
        await showQueue(ctx, ownerId, deps, { filter, sort, page: 0 });
        return true;
      }

      case "snooze_menu": {
        await safeAnswerCallback(ctx);
        const kb = await formatSnoozeKeyboard(
          await binder(deps, ownerId),
          escId,
          filter,
          sort,
          page
        );
        await safeEditCard(ctx, "⏱ Snooze на:", kb);
        return true;
      }

      case "snooze": {
        let mins = p.mins === "morning" ? minutesUntilMorningJerusalem() : Number(p.mins) || 60;
        if (mins <= 0) mins = 60;
        await deps.runAction(ownerId, "ai.escalation.snooze", {
          escalation_id: escId,
          until_minutes: mins,
        });
        await safeAnswerCallback(ctx, { text: `⏱ Скрыто на ${mins}м` });
        await showQueue(ctx, ownerId, deps, { filter, sort, page: 0 });
        return true;
      }

      case "handoff_human":
        await deps.runAction(ownerId, "ai.escalation.handoff_human", {
          escalation_id: escId,
        });
        await safeAnswerCallback(ctx, { text: "👤 Диалог у вас; AI молчит" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId });
        return true;

      case "handoff_ai":
        await deps.runAction(ownerId, "ai.escalation.handoff_ai", {
          escalation_id: escId,
        });
        await safeAnswerCallback(ctx, { text: "🤖 AI снова отвечает в треде" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId });
        return true;

      case "redraft":
        await deps.runAction(ownerId, "ai.escalation.redraft", {
          escalation_id: escId,
        });
        await safeAnswerCallback(ctx, { text: "♻️ Запрошен новый черновик" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId });
        return true;

      case "mute_menu": {
        const bind = await binder(deps, ownerId);
        const kb = new InlineKeyboard()
          .text("1ч", await bind({ a: "mute", id: escId, mins: 60, f: filter, s: sort, p: page }))
          .text("4ч", await bind({ a: "mute", id: escId, mins: 240, f: filter, s: sort, p: page }))
          .text("24ч", await bind({ a: "mute", id: escId, mins: 1440, f: filter, s: sort, p: page }))
          .row()
          .text("🔊 Unmute", await bind({ a: "unmute", id: escId, f: filter, s: sort, p: page }))
          .text("⬅️", await bind({ a: "view", id: escId, f: filter, s: sort, p: page }));
        await safeAnswerCallback(ctx);
        await safeEditCard(ctx, "🔔 Mute тему:", kb);
        return true;
      }

      case "mute":
        await deps.runAction(ownerId, "ai.escalation.mute", {
          escalation_id: escId,
          until_minutes: Number(p.mins) || 60,
        });
        await safeAnswerCallback(ctx, { text: "Тема замьючена" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId });
        return true;

      case "unmute":
        await deps.runAction(ownerId, "ai.escalation.unmute", {
          escalation_id: escId,
        });
        await safeAnswerCallback(ctx, { text: "Mute снят" });
        await showQueue(ctx, ownerId, deps, { filter, sort, page, escId });
        return true;

      case "audit": {
        const { audit } = await deps.audit(ownerId, { escalation_id: escId, limit: 30 });
        await safeAnswerCallback(ctx);
        await ctx.reply(formatAuditBlock(audit, escId), {
          parse_mode: "HTML",
          link_preview_options: LINK_PREVIEW_OFF,
        });
        return true;
      }

      case "copy":
        await safeAnswerCallback(ctx, {
          text: escShortId(escId),
          show_alert: true,
        });
        return true;

      case "templates":
      case "tpl": {
        const templates = listTemplates();
        const bind = await binder(deps, ownerId);
        const kb = new InlineKeyboard();
        for (const t of templates.slice(0, 8)) {
          kb.text(t.title, await bind({ a: "tpl_use", id: escId, tid: t.id, f: filter, s: sort, p: page })).row();
        }
        kb.text("⬅️", await bind({ a: "view", id: escId || "x", f: filter, s: sort, p: page }));
        await safeAnswerCallback(ctx);
        if (action === "templates") {
          await safeEditCard(ctx, formatTemplatesCard(templates), kb);
        } else {
          await safeEditCard(ctx, "📎 Выбери шаблон:", kb);
        }
        return true;
      }

      case "tpl_use": {
        const tid = String(p.tid || "");
        const tpl = listTemplates().find((t) => t.id === tid);
        if (!tpl) {
          await safeAnswerCallback(ctx, { text: "Шаблон не найден", show_alert: true });
          return true;
        }
        const esc = escId ? await loadEsc(ownerId, escId, deps) : null;
        const body = fillTemplate(tpl.body, {
          order_ref: esc?.order_ref || "",
          site_name: "Symbolic Pleasures",
          creator: esc?.creator_slug || "",
          amount: "",
        });
        await startFlow(deps.flowStore, ownerId, "esc_edit", {
          id: escId,
          f: filter,
          s: sort,
          p: page,
          proposed: body,
          prefill: body,
        });
        await safeAnswerCallback(ctx, { text: "Шаблон вставлен — пришли правку или /cancel" });
        await ctx.reply(
          [
            "Шаблон готов. Можешь отправить его как есть следующим сообщением или править.",
            "",
            body,
          ].join("\n")
        );
        return true;
      }

      case "promote": {
        // Hand off to rules wizard with suggested guidance from escalation.
        const esc = await loadEsc(ownerId, escId, deps);
        await startFlow(deps.flowStore, ownerId, "rule_wizard", {
          step: 1,
          assistant: esc.assistant || "all",
          source_escalation_id: esc.id,
          snapshot: {
            name: `Из ${escShortId(esc.id)}: ${safeText(esc.topic || "тема", 60)}`.slice(0, 80),
            priority: 80,
            stop_processing: true,
            enabled: true,
            dry_run: true,
            match: {
              keywords_any: esc.topic ? [esc.topic.slice(0, 40)] : [],
              ...(isMoneyOrLegalTopic(esc) ? { money_like: true, intent_any: ["refund_or_chargeback"] } : {}),
            },
            actions: isMoneyOrLegalTopic(esc)
              ? { force_human: true }
              : {},
            guidance_text: safeText(esc.proposed_answer || esc.question, 900),
            tags: isMoneyOrLegalTopic(esc) ? ["money"] : [],
          },
        });
        await safeAnswerCallback(ctx, { text: "Мастер правила" });
        await ctx.reply(
          [
            "📌 В правило (dry-run)",
            `Имя: Из ${escShortId(esc.id)}: ${safeText(esc.topic || "тема", 60)}`,
            "Тип: Guidance + Routing suggest",
            "",
            "Открой /ai-rules и нажми «Продолжить wizard» или пришли /ai-rule create для шага 1.",
            "Команда: продолжи через кнопки /ai-rules → ➕ (состояние wizard уже сохранено).",
          ].join("\n")
        );
        return true;
      }

      case "test_rules":
        await safeAnswerCallback(ctx, { text: "Открой /ai-test" });
        await ctx.reply(`Для dry-run на этой эскалации: /ai-test ${escShortId(escId)}`);
        return true;

      case "settings_info":
        await safeAnswerCallback(ctx, {
          text: "TODO(HF): settings patch API ещё не доступен",
          show_alert: true,
        });
        return true;

      case "settings_refresh":
        await safeAnswerCallback(ctx);
        await handleAiSettingsCommand(ctx, ownerId, deps);
        return true;

      case "open_order":
        await safeAnswerCallback(ctx, { text: "Заказ" });
        await ctx.reply(
          `Открой заказ: /orders → ${safeText(String(p.ok), 20)} …${shortRef(String(p.oid))}`
        );
        return true;

      case "open_thread":
        await safeAnswerCallback(ctx);
        await ctx.reply(`Тред support: /support → #${shortRef(String(p.tid))}`);
        return true;

      case "open_dispute":
        await safeAnswerCallback(ctx);
        await ctx.reply(`/dispute ${String(p.did)}`);
        return true;

      case "open_session":
        await safeAnswerCallback(ctx, {
          text: `Сессия …${shortRef(String(p.sid))}`,
          show_alert: true,
        });
        return true;

      default:
        await safeAnswerCallback(ctx, { text: "Неизвестное действие", show_alert: true });
        return true;
    }
  } catch (err) {
    console.warn("[aiEsc] callback failed", redactSecrets(err));
    const msg = ownerApiErrorText(err);
    const writesOff =
      err instanceof Error && /write_disabled|writes_disabled/i.test(String((err as { code?: string }).code || msg));
    await safeAnswerCallback(ctx, {
      text: writesOff ? "🛑 Запись AI-эскалаций выключена" : msg,
      show_alert: true,
    });
    return true;
  }
}

/** Handle owner text while an escalation edit/dismiss flow is active. */
export async function handleEscalationTextFlow(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: OwnerAiEscDeps,
  text: string
): Promise<boolean> {
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return false;
  const ownerId = String(ctx.from!.id);
  const flow = await deps.flowStore.get(ownerId);
  if (!flow) return false;
  if (flow.kind !== "esc_edit" && flow.kind !== "esc_dismiss_other") return false;

  if (text.trim() === "/cancel") {
    await deps.flowStore.clear(ownerId);
    await ctx.reply("Отменено.");
    return true;
  }

  if (flow.kind === "esc_dismiss_other") {
    const escId = String(flow.payload.id || "");
    const reason = text.trim().slice(0, 300);
    if (reason.length < 2) {
      await ctx.reply("Слишком коротко — напиши причину.");
      return true;
    }
    try {
      await deps.runAction(ownerId, "ai.escalation.dismiss", {
        escalation_id: escId,
        reason,
      });
      await deps.flowStore.clear(ownerId);
      await ctx.reply("🗑 Эскалация отклонена");
    } catch (err) {
      await ctx.reply(ownerApiErrorText(err));
    }
    return true;
  }

  // esc_edit
  const escId = String(flow.payload.id || "");
  const body = text.replace(/\r\n?/g, "\n").trim();
  if (!body || body.length > 3500) {
    await ctx.reply("Текст пустой или слишком длинный (макс ~3500).");
    return true;
  }
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(`${escId}|${body}`, "utf8").digest("hex");
  await startFlow(deps.flowStore, ownerId, "esc_edit", {
    ...flow.payload,
    pending_answer: body,
    pending_hash: hash,
  });
  const { data: sendData } = await bindCb(deps.cbStore, {
    kind: "esc",
    ownerId,
    payload: {
      a: "edit_send",
      id: escId,
      answer: body,
      hash,
      f: flow.payload.f,
      s: flow.payload.s,
      p: flow.payload.p,
    },
  });
  const bind = await binder(deps, ownerId);
  const kb = new InlineKeyboard()
    .text({ text: "✅ Отправить", style: "success" }, sendData)
    .text("✏️ Ещё", await bind({ a: "edit", id: escId, f: flow.payload.f, s: flow.payload.s, p: flow.payload.p }))
    .text("❌ Отмена", await bind({ a: "view", id: escId, f: flow.payload.f, s: flow.payload.s, p: flow.payload.p }));

  await ctx.reply(
    [
      "<b>Превью ответа</b>",
      htmlQuote(escapeHtml(safeText(body, 2000)), true),
      `Hash: ${hash.slice(0, 12)}`,
    ].join("\n"),
    { parse_mode: "HTML", reply_markup: kb, link_preview_options: LINK_PREVIEW_OFF }
  );
  return true;
}

export async function formatEscalationPushCard(
  esc: AiEscalation,
  deps: OwnerAiEscDeps,
  ownerId: string
): Promise<{ text: string; replyMarkup: InlineKeyboard }> {
  return buildEscalationCard({
    items: [esc],
    page: 0,
    filter: "open",
    sort: "newest",
    ownerId,
    bind: await binder(deps, ownerId),
    publicBaseUrl: deps.publicBaseUrl,
  });
}
