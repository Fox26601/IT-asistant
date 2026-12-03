import { Bot, Context, InlineKeyboard, webhookCallback } from "grammy";
import type { Hono } from "hono";
import {
  config,
  parseOwnerUserIds,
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
import { isOwnerPrivateContext } from "../owner-assistant/ownerAuth.js";
import { shortRef } from "../owner-assistant/textSafety.js";
import {
  DIALOGUE_DISABLED_MEDIA_NOTICE,
  defaultOwnerDialogueDeps,
  handleOwnerDialogue,
  type OwnerDialogueDeps,
} from "../owner-assistant/ownerDialogue.js";
import {
  fetchDigest,
  fetchHealth,
  fetchOrders,
  fetchOwnerDispute,
  fetchStuck,
  ownerApiErrorText,
  probeSiteReady,
  type OwnerDigest,
  type OwnerDisputeStatus,
  type OwnerHealth,
  type OwnerOrderItem,
  type OwnerStuckReport,
} from "../owner-assistant/ownerApi.js";
import {
  formatDigest,
  formatDisputeStatus,
  formatHealth,
  formatOrders,
  formatStuck,
} from "../owner-assistant/digestFormat.js";
import {
  buildActionInlineKeyboard,
  extractActionButtons,
} from "../owner-assistant/eventFormat.js";
import {
  defaultOwnerWriteDeps,
  handleOwnerCallbackQuery,
  handleOwnerPauseCommand,
  type OwnerWriteDeps,
} from "../owner-assistant/actionCallbacks.js";
import {
  defaultOwnerModerationDeps,
  handleCreatorsCommand,
  handleModerationCallback,
  handleModerationCommand,
  handleTakedownCommand,
  handleTakedownReply,
  type OwnerModerationDeps,
} from "../owner-assistant/moderationFlow.js";
import {
  defaultOwnerMailDeps,
  handleMailCallback,
  handleMailCommand,
  orderMailButtonData,
  type OwnerMailDeps,
} from "../owner-assistant/mailFlow.js";
import {
  defaultOwnerSupportDeps,
  handleReplyCommand,
  handleSupportCallback,
  handleSupportCommand,
  type OwnerSupportDeps,
} from "../owner-assistant/supportFlow.js";

/** Read-only data sources behind the owner commands; replaced in tests. */
export type OwnerReads = {
  orders(id: string, q: { kind?: string; status?: string; limit?: number }): Promise<OwnerOrderItem[]>;
  stuck(id: string, limit: number): Promise<OwnerStuckReport>;
  digest(id: string, period: "daily" | "weekly"): Promise<OwnerDigest>;
  health(id: string): Promise<OwnerHealth>;
  siteReady(): Promise<boolean>;
  dispute?(id: string, disputeId: string): Promise<OwnerDisputeStatus>;
};

const defaultOwnerReads: OwnerReads = {
  orders: (id, q) => fetchOrders(id, q),
  stuck: (id, limit) => fetchStuck(id, limit),
  digest: (id, period) => fetchDigest(id, period),
  health: (id) => fetchHealth(id),
  siteReady: () => probeSiteReady(),
  dispute: (id, disputeId) => fetchOwnerDispute(id, disputeId),
};


function safeWebhookLogUrl(): string {
  return `${config.publicBaseUrl}/telegram/webhook/…`;
}

export type ClientBotDeps = {
  token?: string;
  ownerUserId?: string;
  /** Numeric owner allowlist; defaults to TELEGRAM_OWNER_USER_IDS plus the legacy single id. */
  ownerUserIds?: string[];
  ownerReads?: OwnerReads;
  ownerWrites?: OwnerWriteDeps;
  ownerMail?: OwnerMailDeps;
  ownerModeration?: OwnerModerationDeps;
  ownerSupport?: OwnerSupportDeps;
  ownerDialogue?: OwnerDialogueDeps;
  ownerMode?: OwnerModeStore;
  /** Runs one buyer turn for an incoming message. */
  clientTurn?: (ctx: Context, text: string) => Promise<void>;
  /** Starts the buyer flow for /start and /client. */
  clientStart?: (ctx: Context, payload: string | undefined) => Promise<void>;
};

export function createClientBot(deps: ClientBotDeps = {}): Bot {
  const bot = new Bot(deps.token ?? config.telegramToken);
  const ownerUserId = deps.ownerUserId ?? config.ownerUserId;
  const ownerAllowlist =
    deps.ownerUserIds ??
    parseOwnerUserIds(config.ownerUserIds.join(","), ownerUserId);
  const reads = deps.ownerReads ?? defaultOwnerReads;
  const writes = deps.ownerWrites ?? defaultOwnerWriteDeps();
  const mail = deps.ownerMail ?? defaultOwnerMailDeps();
  const moderation = deps.ownerModeration ?? defaultOwnerModerationDeps();
  const support = deps.ownerSupport ?? defaultOwnerSupportDeps(mail);
  const dialogue = deps.ownerDialogue ?? defaultOwnerDialogueDeps(support, mail, ownerAllowlist);
  const ownerMode = deps.ownerMode ?? metaOwnerModeStore;
  const clientTurn = deps.clientTurn ?? processText;

  const isOwnerSender = (ctx: Context): boolean => {
    const fromId = ctx.from?.id;
    if (!fromId || ctx.from?.is_bot) return false;
    return ownerAllowlist.includes(String(fromId));
  };

  /** Owner data commands: allowlisted human, private chat; everyone else is ignored without any reply or data call. */
  const ownerCommand =
    (run: (ctx: Context, ownerId: string) => Promise<void>) =>
    async (ctx: Context) => {
      if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return;
      const ownerId = String(ctx.from!.id);
      try {
        await run(ctx, ownerId);
      } catch (err) {
        console.warn("[ownerCmd]", redactSecrets(err));
        await ctx.reply(ownerApiErrorText(err));
      }
    };

  /** One "write to customer" button per listed order (skipped when the id does not fit callback_data). */
  const mailButtons = (items: OwnerOrderItem[]): InlineKeyboard | undefined => {
    if (!writes.assistantEnabled) return undefined;
    const kb = new InlineKeyboard();
    let any = false;
    for (const it of items.slice(0, 10)) {
      const data = orderMailButtonData(it.kind, it.id);
      if (!data) continue;
      kb.text(`✉️ …${shortRef(it.ref || it.id)}`, data).row();
      any = true;
    }
    return any ? kb : undefined;
  };

  /** True when the message was handled for the owner (notice or dialogue) and the buyer dialogue must not run. */
  const ownerHandled = async (ctx: Context, text?: string): Promise<boolean> => {
    const owner = isOwnerSender(ctx);
    const route = routeIncoming({
      isOwner: owner,
      isPrivate: ctx.chat?.type === "private",
      clientMode: owner ? await ownerMode.isClient() : false,
      dialogueEnabled: dialogue.enabled,
    });
    if (route === "client") return false;
    if (route === "owner_dialogue") {
      if (text === undefined) await ctx.reply(DIALOGUE_DISABLED_MEDIA_NOTICE);
      else await handleOwnerDialogue(ctx, text, dialogue);
      return true;
    }
    await ctx.reply(OWNER_TEXT_NOTICE);
    return true;
  };

  /** Owner: DM /owner → saves your user chat.id for ops/lead notifies. */
  bot.command("owner", async (ctx) => {
    try {
      const chatId = ctx.chat?.id;
      const fromId = ctx.from?.id;
      // Fail closed: without a configured owner user id nobody can rebind notifies.
      if (!fromId || !isOwnerSender(ctx)) {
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
          "/orders [payment|booking|customs|physical] — latest orders",
          "/pending — orders waiting for action",
          "/stuck — overdue bookings and customs",
          "/digest [weekly] — summary now",
          "/pause — pause or resume bookings and customs intake",
          "/mail — draft an e-mail to an order's customer (confirm by button)",
          "/support — support inbox summary and reply drafts",
          "/dispute <id> — dispute status, evidence and auto-contest control",
          "/moderation — pending content reports (dismiss, resolve, takedown by button)",
          "/creators [active] — creators awaiting activation (approve needs KYC)",
          "/takedown <report id> <reason> — hide reported content (confirm by button)",
          "/status — system status",
          "/client — try the client flow",
        ].join("\n")
      );
      return;
    }
    await startClientFlow(ctx, payload);
  });

  bot.command("orders", ownerCommand(async (ctx, ownerId) => {
    const arg = ctx.match?.toString().trim().toLowerCase() || "payment";
    if (!["payment", "booking", "customs", "physical"].includes(arg)) {
      await ctx.reply("Использование: /orders [payment|booking|customs|physical]");
      return;
    }
    const items = await reads.orders(ownerId, { kind: arg, limit: 10 });
    await ctx.reply(formatOrders(`Последние: ${arg}`, items), {
      reply_markup: mailButtons(items),
    });
  }));

  bot.command("pending", ownerCommand(async (ctx, ownerId) => {
    const kinds = ["booking", "customs", "physical"];
    const lists = await Promise.all(
      kinds.map((kind) => reads.orders(ownerId, { kind, status: "open", limit: 10 }))
    );
    const total = lists.reduce((n, l) => n + l.length, 0);
    if (!total) {
      await ctx.reply("Ждущих действий заказов нет.");
      return;
    }
    await ctx.reply(
      lists
        .map((items, i) => (items.length ? formatOrders(`Ждут действия: ${kinds[i]}`, items) : ""))
        .filter(Boolean)
        .join("\n\n")
    );
  }));

  bot.command("stuck", ownerCommand(async (ctx, ownerId) => {
    await ctx.reply(formatStuck(await reads.stuck(ownerId, 20)));
  }));

  bot.command("digest", ownerCommand(async (ctx, ownerId) => {
    const weekly = ctx.match?.toString().trim().toLowerCase() === "weekly";
    await ctx.reply(formatDigest(await reads.digest(ownerId, weekly ? "weekly" : "daily")));
  }));

  bot.command("pause", ownerCommand(async (ctx, ownerId) => {
    await handleOwnerPauseCommand(ctx, ownerId, writes);
  }));

  bot.command("mail", ownerCommand(async (ctx, ownerId) => {
    await handleMailCommand(ctx, ownerId, mail);
  }));

  bot.command("support", ownerCommand(async (ctx, ownerId) => {
    await handleSupportCommand(ctx, ownerId, support);
  }));

  bot.command("reply", ownerCommand(async (ctx, ownerId) => {
    await handleReplyCommand(ctx, ownerId, support);
  }));

  bot.command("moderation", ownerCommand(async (ctx, ownerId) => {
    await handleModerationCommand(ctx, ownerId, moderation);
  }));

  bot.command("creators", ownerCommand(async (ctx, ownerId) => {
    await handleCreatorsCommand(ctx, ownerId, moderation);
  }));

  bot.command("takedown", ownerCommand(async (ctx, ownerId) => {
    await handleTakedownCommand(ctx, ownerId, moderation);
  }));

  bot.command("dispute", ownerCommand(async (ctx, ownerId) => {
    const disputeId = ctx.match?.toString().trim() ?? "";
    if (!disputeId) {
      await ctx.reply("Использование: /dispute <id>");
      return;
    }
    const readDispute = reads.dispute ?? defaultOwnerReads.dispute!;
    const d = await readDispute(ownerId, disputeId);
    const buttons = extractActionButtons(d.stop_button ? [d.stop_button] : []);
    if (!buttons.length && d.can_stop && writes.assistantEnabled) {
      const issued = await writes.issue(ownerId, {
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
    const keyboard = buildActionInlineKeyboard(buttons);
    await ctx.reply(
      formatDisputeStatus(d),
      keyboard ? { reply_markup: keyboard } : undefined
    );
  }));

  bot.on("callback_query:data", async (ctx) => {
    if (await handleModerationCallback(ctx, ownerAllowlist, moderation)) return;
    if (await handleMailCallback(ctx, ownerAllowlist, mail)) return;
    if (await handleSupportCallback(ctx, ownerAllowlist, support)) return;
    await handleOwnerCallbackQuery(ctx, ownerAllowlist, writes);
  });

  bot.command("status", async (ctx) => {
    if (isOwnerPrivateContext(ctx, ownerAllowlist)) {
      await ownerCommand(async (c, ownerId) => {
        const [health, ready] = await Promise.all([
          reads.health(ownerId),
          reads.siteReady(),
        ]);
        await c.reply(formatHealth(health, ready));
      })(ctx);
      return;
    }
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
    if (await handleTakedownReply(ctx, ownerAllowlist, moderation)) return;
    if (await ownerHandled(ctx, ctx.message.text)) return;
    await clientTurn(ctx, ctx.message.text);
  });

  bot.on("message:photo", async (ctx) => {
    if (await ownerHandled(ctx)) return;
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
    if (await ownerHandled(ctx)) return;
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
