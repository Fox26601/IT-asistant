import type { Bot } from "grammy";
import type { BotCommand } from "grammy/types";
import { resolveMiniAppUrl } from "../owner-assistant/miniAppAuth.js";
import { redactSecrets } from "../shared/security/redact.js";

export const CLIENT_COMMANDS: readonly BotCommand[] = [
  { command: "start", description: "Start booking or ask a question" },
  { command: "status", description: "Check your current request status" },
];

export const OWNER_COMMANDS: readonly BotCommand[] = [
  { command: "start", description: "Панель управления владельца" },
  { command: "orders", description: "Последние заказы и оплаты" },
  { command: "pending", description: "Заказы, ждущие действия" },
  { command: "stuck", description: "Зависшие брони, кастомы и доставка" },
  { command: "digest", description: "Сводка за 24 ч или неделю" },
  { command: "status", description: "Статус сайта, БД и очередей" },
  { command: "support", description: "Обращения и чаты поддержки" },
  { command: "moderation", description: "Очередь жалоб на контент" },
  { command: "creators", description: "Креаторы на активации / активные" },
  { command: "pause", description: "Пауза и возобновление приёма" },
  { command: "mail", description: "Черновик письма клиенту" },
  { command: "reply", description: "Быстрый ответ в чат поддержки" },
  { command: "dispute", description: "Карточка диспута и авто-оспаривание" },
  { command: "takedown", description: "Снять контент по жалобе" },
  { command: "escalations", description: "Очередь AI-эскалаций" },
  { command: "escalation", description: "Карточка AI-эскалации" },
  { command: "ai_settings", description: "AI настройки / thresholds" },
  { command: "ai_rules", description: "Live Rules Engine" },
  { command: "ai_rule", description: "Открыть / создать правило" },
  { command: "ai_test", description: "Dry-run правил" },
  { command: "ai_templates", description: "Шаблоны ответов AI" },
  { command: "ai_audit", description: "Аудит AI / rules" },
  { command: "owner", description: "Привязать этот чат к алертам" },
  { command: "client", description: "Проверить клиентский сценарий" },
];

export type BotProfileResult = {
  commandsApplied: boolean;
  ownerScopes: number;
  menuButtonApplied: number;
  inlineModeApplied: boolean;
  miniAppUrl: string | null;
};

/**
 * Applies scoped Telegram bot menu commands and owner-only Mini App menu button.
 * Customers keep default commands + default menu; only allowlisted owner chat_ids
 * receive the full Russian command menu and the Web App button.
 */
export async function applyOwnerBotProfile(
  bot: Bot,
  opts: {
    publicBaseUrl: string;
    ownerUserIds: readonly string[];
    enableInlineSettings?: boolean;
  }
): Promise<BotProfileResult> {
  const miniAppUrl = resolveMiniAppUrl(opts.publicBaseUrl);
  let commandsApplied = false;
  let ownerScopes = 0;
  let menuButtonApplied = 0;
  let inlineModeApplied = false;

  try {
    await bot.api.setMyCommands([...CLIENT_COMMANDS], { scope: { type: "default" } });
    await bot.api.setMyCommands([...CLIENT_COMMANDS], { scope: { type: "all_private_chats" } });
    await bot.api.setChatMenuButton({ menu_button: { type: "commands" } });
    commandsApplied = true;
  } catch (err) {
    console.warn("[botProfile] default commands/menu setup failed", redactSecrets(err));
  }

  for (const rawId of opts.ownerUserIds) {
    const chatId = Number(rawId);
    if (!Number.isSafeInteger(chatId) || chatId <= 0) continue;
    try {
      await bot.api.setMyCommands([...OWNER_COMMANDS], {
        scope: { type: "chat", chat_id: chatId },
      });
      ownerScopes++;
    } catch (err) {
      console.warn(`[botProfile] setMyCommands chat=${chatId} failed`, redactSecrets(err));
    }
    if (miniAppUrl) {
      try {
        await bot.api.setChatMenuButton({
          chat_id: chatId,
          menu_button: {
            type: "web_app",
            text: "Панель",
            web_app: { url: miniAppUrl },
          },
        });
        menuButtonApplied++;
      } catch (err) {
        console.warn(`[botProfile] setChatMenuButton chat=${chatId} failed`, redactSecrets(err));
      }
    }
  }

  if (opts.enableInlineSettings) {
    try {
      const raw = (bot.api as unknown as { raw?: Record<string, unknown> }).raw;
      const fn = raw && typeof raw.setMySettings === "function"
        ? (raw.setMySettings as (args: Record<string, unknown>) => Promise<unknown>)
        : null;
      if (fn) {
        await fn({
          supports_inline_queries: true,
          inline_query_placeholder: "ref заказа, вид или dispute id…",
        });
        inlineModeApplied = true;
      }
    } catch (err) {
      console.warn("[botProfile] setMySettings failed (enable /setinline in @BotFather if needed)", redactSecrets(err));
    }
  }

  return {
    commandsApplied,
    ownerScopes,
    menuButtonApplied,
    inlineModeApplied,
    miniAppUrl,
  };
}
