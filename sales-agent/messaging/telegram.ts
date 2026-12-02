import { Bot, Context, webhookCallback } from "grammy";
import type { Hono } from "hono";
import {
  config,
  telegramWebhookPath,
  telegramWebhookUrl,
} from "../config/env.js";
import {
  getOrCreateOpenSession,
  saveSession,
} from "../sales-manager/db/sessions.js";
import { handleUserTurn } from "../sales-manager/agent/dialogue.js";
import { describePhoto } from "../shared/media/photo.js";
import { transcribeAudio } from "../shared/media/audio.js";
import {
  resolveBotId,
  resolveOwnerChatId,
  setOwnerChatOverride,
} from "./ownerChat.js";
import {
  OWNER_TEXT_NOTICE,
  metaOwnerModeStore,
  routeIncoming,
  type OwnerModeStore,
} from "./ownerMode.js";
import { authorizeTelegramSecretToken } from "../shared/security/webhookAuth.js";
import { redactSecrets } from "../shared/security/redact.js";


function safeWebhookLogUrl(): string {
  return `${config.publicBaseUrl}/telegram/webhook/…`;
}

export type ClientBotDeps = {
  token?: string;
  ownerUserId?: string;
  ownerMode?: OwnerModeStore;
  /** Runs one buyer turn for an incoming message. */
  clientTurn?: (ctx: Context, text: string) => Promise<void>;
  /** Starts the buyer flow for /start and /client. */
  clientStart?: (ctx: Context, payload: string | undefined) => Promise<void>;
};

export function createClientBot(deps: ClientBotDeps = {}): Bot {
  const bot = new Bot(deps.token ?? config.telegramToken);
  const ownerUserId = deps.ownerUserId ?? config.ownerUserId;
  const ownerMode = deps.ownerMode ?? metaOwnerModeStore;
  const clientTurn = deps.clientTurn ?? processText;

  const isOwnerSender = (ctx: Context): boolean => {
    const fromId = ctx.from?.id;
    return Boolean(ownerUserId && fromId && String(fromId) === ownerUserId);
  };

  /** True when the owner notice was sent and the buyer dialogue must not run. */
  const ownerNoticeSent = async (ctx: Context): Promise<boolean> => {
    const owner = isOwnerSender(ctx);
    const route = routeIncoming({
      isOwner: owner,
      isPrivate: ctx.chat?.type === "private",
      clientMode: owner ? await ownerMode.isClient() : false,
    });
    if (route === "client") return false;
    await ctx.reply(OWNER_TEXT_NOTICE);
    return true;
  };

  /** Owner: DM /owner → saves your user chat.id for ops/lead notifies. */
  bot.command("owner", async (ctx) => {
    try {
      const chatId = ctx.chat?.id;
      const fromId = ctx.from?.id;
      // Fail closed: without a configured owner user id nobody can rebind notifies.
      if (!ownerUserId || !fromId || String(fromId) !== ownerUserId) {
        console.warn("[owner] rejected /owner from non-owner");
        return;
      }
      if (!chatId || ctx.chat.type !== "private") {
        await ctx.reply("Run /owner in a private chat with this bot.");
        return;
      }
      const botId = await resolveBotId();
      if (botId && String(fromId) === botId) {
        await ctx.reply(
          "This chat is the bot itself — use your personal Telegram account."
        );
        return;
      }
      try {
        await setOwnerChatOverride(String(chatId));
      } catch (err) {
        console.error("[owner] persist failed", redactSecrets(err));
      }
      const envMatches = config.ownerChatId === String(chatId);
      await ctx.reply(
        [
          "Owner chat registered for notifies.",
          `chat_id=${chatId}`,
          envMatches
            ? "OWNER_TELEGRAM_CHAT_ID already matches this chat."
            : "Also set OWNER_TELEGRAM_CHAT_ID on Vercel (Project → Settings → Environment Variables) so it survives redeploy.",
        ].join("\n")
      );
    } catch (err) {
      console.error("[owner] handler failed", redactSecrets(err));
      try {
        await ctx.reply(
          "Could not finish /owner. Try again in a moment, or check Vercel logs."
        );
      } catch {
        /* ignore */
      }
    }
  });

  const defaultClientStart = async (ctx: Context, payload: string | undefined) => {
    const userId = String(ctx.from?.id || ctx.chat?.id);
    const session = await getOrCreateOpenSession("telegram", userId, {
      contact: ctx.from?.username ? `@${ctx.from.username}` : undefined,
      clientName: [ctx.from?.first_name, ctx.from?.last_name]
        .filter(Boolean)
        .join(" "),
    });
    if (payload?.startsWith("web_")) {
      const note = `Linked from web lead ${payload}`;
      const notes = session.slots.notes || "";
      if (!notes.split("\n").some((line) => line.trim() === note)) {
        session.slots.notes = `${notes}\n${note}`.trim();
        await saveSession(session);
      }
    }
    const result = await handleUserTurn(
      session,
      "Client opened the bot with /start. Greet briefly and start qualifying their booking needs."
    );
    await ctx.reply(result.reply);
  };

  const startClientFlow = async (ctx: Context, payload: string | undefined) => {
    if (isOwnerSender(ctx)) await ownerMode.setClient(true);
    await (deps.clientStart ?? defaultClientStart)(ctx, payload);
  };

  bot.command("client", (ctx) => startClientFlow(ctx, undefined));

  bot.command("start", async (ctx) => {
    const payload = ctx.match?.toString().trim();
    const forceClient = payload === "client";
    if (isOwnerSender(ctx) && !forceClient) {
      if (ctx.chat?.type !== "private") {
        await ctx.reply("Run /start in a private chat with this bot.");
        return;
      }
      await ownerMode.setClient(false);
      let registered = false;
      try {
        registered = (await resolveOwnerChatId()) === String(ctx.chat.id);
      } catch {
        registered = false;
      }
      await ctx.reply(
        [
          "Owner mode.",
          registered
            ? "Notifies are delivered to this chat."
            : "This chat is not registered for notifies yet — send /owner.",
          "/owner — register this chat for notifies",
          "/status — current session",
          "/client — try the client flow",
        ].join("\n")
      );
      return;
    }
    await startClientFlow(ctx, payload);
  });

  bot.command("status", async (ctx) => {
    const userId = String(ctx.from?.id || "");
    const session = await getOrCreateOpenSession("telegram", userId);
    await ctx.reply(
      `Session ${session.id}\nStatus: ${session.status}\nSlots: ${JSON.stringify(
        session.slots,
        null,
        2
      )}`
    );
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.message.text.startsWith("/")) return;
    if (await ownerNoticeSent(ctx)) return;
    await clientTurn(ctx, ctx.message.text);
  });

  bot.on("message:photo", async (ctx) => {
    if (await ownerNoticeSent(ctx)) return;
    const photos = ctx.message.photo;
    const best = photos[photos.length - 1];
    const file = await ctx.api.getFile(best.file_id);
    if (!file.file_path) {
      await ctx.reply("Couldn’t download that photo — please try again.");
      return;
    }
    // Token is required by Telegram file API; never log this URL.
    const url = `https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`;
    await ctx.reply("Looking at your photo…");
    const description = await describePhoto({ url });
    const caption = ctx.message.caption?.trim();
    const userText = caption
      ? `[Photo] ${description}\nClient caption: ${caption}`
      : `[Photo] ${description}`;
    await clientTurn(ctx, userText);
  });

  async function handleAudio(ctx: Context) {
    if (await ownerNoticeSent(ctx)) return;
    const voice = ctx.message?.voice || ctx.message?.audio;
    if (!voice) return;
    const file = await ctx.api.getFile(voice.file_id);
    if (!file.file_path) {
      await ctx.reply("Couldn’t download that audio — please try again.");
      return;
    }
    await ctx.reply("Listening…");
    const url = `https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`;
    const res = await fetch(url);
    const buf = Buffer.from(await res.arrayBuffer());
    const ext = file.file_path.split(".").pop() || "ogg";
    const transcript = await transcribeAudio(buf, `voice.${ext}`);
    await clientTurn(ctx, `[Voice transcript] ${transcript}`);
  }

  bot.on("message:voice", handleAudio);
  bot.on("message:audio", handleAudio);

  bot.catch((err) => {
    console.error("[telegram]", redactSecrets(err));
  });

  return bot;
}

/**
 * Mount Telegram updates (path secret + X-Telegram-Bot-Api-Secret-Token).
 * Path: /telegram/webhook/<TELEGRAM_WEBHOOK_SECRET>
 */
export function mountTelegramWebhook(app: Hono, bot: Bot): string {
  const path = telegramWebhookPath();
  const handleUpdate = webhookCallback(bot, "std/http");
  app.post(path, async (c) => {
    // Path already includes TELEGRAM_WEBHOOK_SECRET; the secret_token header
    // registered via setWebhook is required in addition.
    if (!authorizeTelegramSecretToken(c)) {
      return c.text("unauthorized", 401);
    }
    try {
      return await handleUpdate(c.req.raw);
    } catch (err) {
      console.error("[telegram webhook]", redactSecrets(err));
      return c.text("webhook error", 500);
    }
  });
  return path;
}

/**
 * Point Telegram at PUBLIC_BASE_URL webhook. Idempotent.
 * Sets secret_token so Telegram sends X-Telegram-Bot-Api-Secret-Token.
 * Does NOT drop pending updates (avoids losing /owner while re-pointing).
 */
export async function registerTelegramWebhook(
  bot: Bot,
  opts: { dropPending?: boolean } = {}
): Promise<{ url: string; changed: boolean }> {
  const url = telegramWebhookUrl();
  let changed = true;
  try {
    const info = await bot.api.getWebhookInfo();
    if (info.url === url) changed = false;
  } catch {
    /* still setWebhook */
  }
  // Always setWebhook so secret_token stays applied after deploys.
  await bot.api.setWebhook(url, {
    drop_pending_updates: Boolean(opts.dropPending),
    secret_token: config.telegramWebhookSecret,
  });
  console.log(
    `[telegram] webhook ${changed ? "set" : "refreshed"} → ${safeWebhookLogUrl()}`
  );
  return { url, changed };
}

export async function clearTelegramWebhook(bot: Bot): Promise<void> {
  await bot.api.deleteWebhook({ drop_pending_updates: false });
  console.log("[telegram] webhook cleared (long polling)");
}

async function processText(ctx: Context, text: string) {
  const userId = String(ctx.from?.id || ctx.chat?.id);
  const session = await getOrCreateOpenSession("telegram", userId, {
    contact: ctx.from?.username ? `@${ctx.from.username}` : undefined,
  });
  try {
    if (ctx.chat?.id) {
      await ctx.api.sendChatAction(ctx.chat.id, "typing");
    }
    const result = await handleUserTurn(session, text);
    await ctx.reply(result.reply);
  } catch (err) {
    console.error("[telegram turn]", redactSecrets(err));
    await ctx.reply(
      "Something went wrong on my side. Please send that again in a moment."
    );
  }
}
