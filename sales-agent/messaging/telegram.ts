import { Bot, Context, Keyboard, webhookCallback } from "grammy";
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
import {
  DIALOGUE_DISABLED_MEDIA_NOTICE,
  defaultOwnerDialogueDeps,
  handleOwnerDialogue,
  type OwnerDialogueDeps,
} from "../owner-assistant/ownerDialogue.js";
import {
  fetchDigest,
  fetchHealth,
  fetchOrderDetail,
  fetchOrders,
  fetchOwnerDispute,
  fetchStuck,
  ownerApiErrorText,
  probeSiteReady,
  type OwnerDigest,
  type OwnerDisputeStatus,
  type OwnerHealth,
  type OwnerOrderDetail,
  type OwnerOrderItem,
  type OwnerStuckReport,
} from "../owner-assistant/ownerApi.js";
import { extractActionButtons } from "../owner-assistant/eventFormat.js";
import {
  buildAiControlView,
  buildDigestView,
  buildDisputeView,
  buildOrdersView,
  buildOwnerHomeView,
  buildPendingView,
  buildStatusView,
  buildStuckView,
  type OrderKindFilter,
} from "../owner-assistant/cardsView.js";

/** Persistent owner reply-keyboard labels (tap → AI control / home). */
export const OWNER_KB_AI = "🤖 Управление AI";
export const OWNER_KB_HOME = "🏠 Панель";

function ownerReplyKeyboard(): Keyboard {
  return new Keyboard().text(OWNER_KB_AI).text(OWNER_KB_HOME).resized().persistent();
}
import {
  defaultOwnerCardsDeps,
  handleOwnerCardCallback,
  loadOrdersForFilter,
  loadPendingItems,
  replyHtmlCard,
  type OwnerCardsDeps,
} from "../owner-assistant/cardsCallbacks.js";
import {
  defaultInlineSearchDeps,
  handleOwnerInlineQuery,
  type InlineSearchDeps,
} from "../owner-assistant/inlineSearch.js";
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
  type OwnerMailDeps,
} from "../owner-assistant/mailFlow.js";
import {
  defaultOwnerSupportDeps,
  handleReplyCommand,
  handleSupportCallback,
  handleSupportCommand,
  type OwnerSupportDeps,
} from "../owner-assistant/supportFlow.js";
import {
  handleMediaHandoffCallback,
  handleMediaHandoffPhoto,
} from "../owner-assistant/mediaHandoffFlow.js";
import {
  defaultOwnerAiEscDeps,
  handleAiAuditCommand,
  handleAiSettingsCommand,
  handleAiTemplatesCommand,
  handleEscalationCallback,
  handleEscalationCommand,
  handleEscalationsCommand,
  handleEscalationTextFlow,
  type OwnerAiEscDeps,
} from "../owner-assistant/escalationFlow.js";
import {
  defaultOwnerAiRulesDeps,
  handleAiRuleCommand,
  handleAiRulesCommand,
  handleAiTestCommand,
  handleRulesCallback,
  handleRulesDocument,
  handleRulesTextFlow,
  type OwnerAiRulesDeps,
} from "../owner-assistant/rulesFlow.js";

/** Read-only data sources behind the owner commands; replaced in tests. */
export type OwnerReads = {
  orders(id: string, q: { kind?: string; status?: string; limit?: number }): Promise<OwnerOrderItem[]>;
  orderDetail?(id: string, kind: string, orderId: string): Promise<OwnerOrderDetail>;
  stuck(id: string, limit: number): Promise<OwnerStuckReport>;
  digest(id: string, period: "daily" | "weekly"): Promise<OwnerDigest>;
  health(id: string): Promise<OwnerHealth>;
  siteReady(): Promise<boolean>;
  dispute?(id: string, disputeId: string): Promise<OwnerDisputeStatus>;
};

const defaultOwnerReads: OwnerReads = {
  orders: (id, q) => fetchOrders(id, q),
  orderDetail: (id, kind, orderId) => fetchOrderDetail(id, kind, orderId),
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
  ownerAiEsc?: OwnerAiEscDeps;
  ownerAiRules?: OwnerAiRulesDeps;
  ownerCards?: Partial<OwnerCardsDeps>;
  inlineSearch?: InlineSearchDeps;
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
  const aiEsc = deps.ownerAiEsc ?? defaultOwnerAiEscDeps();
  const aiRules = deps.ownerAiRules ?? defaultOwnerAiRulesDeps();
  const ownerMode = deps.ownerMode ?? metaOwnerModeStore;
  const clientTurn = deps.clientTurn ?? processText;

  const baseCards = defaultOwnerCardsDeps();
  const cards: OwnerCardsDeps = {
    ...baseCards,
    assistantEnabled: writes.assistantEnabled,
    orders: (id, q) => reads.orders(id, q),
    orderDetail: (id, kind, orderId) =>
      reads.orderDetail ? reads.orderDetail(id, kind, orderId) : baseCards.orderDetail(id, kind, orderId),
    stuck: (id, limit) => reads.stuck(id, limit),
    digest: (id, period) => reads.digest(id, period),
    health: (id) => reads.health(id),
    siteReady: () => reads.siteReady(),
    intake: (id) => writes.intake(id),
    queue: (id, limit) => moderation.queue(id, limit),
    creators: (id, state, limit) => moderation.creators(id, state, limit),
    supportSummary: (id) => support.summary(id),
    supportThread: (id, threadId) => support.thread(id, threadId),
    dispute: (id, disputeId) =>
      reads.dispute ? reads.dispute(id, disputeId) : baseCards.dispute(id, disputeId),
    ...deps.ownerCards,
  };

  const inlineSearch: InlineSearchDeps = deps.inlineSearch ?? {
    assistantEnabled: writes.assistantEnabled,
    orders: (id, q) => reads.orders(id, q),
    stuck: (id, limit) => reads.stuck(id, limit),
    dispute: (id, disputeId) =>
      reads.dispute ? reads.dispute(id, disputeId) : defaultInlineSearchDeps().dispute(id, disputeId),
    checkRateLimit: baseCards.checkRateLimit,
  };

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

  const mediaHandoffDeps = {
    botToken: deps.token ?? config.telegramToken,
    assistantEnabled: writes.assistantEnabled,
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
      if (text === undefined) {
        if (await handleMediaHandoffPhoto(ctx, ownerAllowlist, mediaHandoffDeps)) return true;
        await ctx.reply(DIALOGUE_DISABLED_MEDIA_NOTICE);
      } else await handleOwnerDialogue(ctx, text, dialogue);
      return true;
    }
    if (text === undefined && (await handleMediaHandoffPhoto(ctx, ownerAllowlist, mediaHandoffDeps))) {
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
      "Client opened the bot with /start. Greet briefly and start qualifying their booking needs.",
      {
        channel: "telegram",
        telegram_user_id: userId,
      }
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
      await replyHtmlCard(
        ctx,
        buildOwnerHomeView({ registered, publicBaseUrl: cards.publicBaseUrl })
      );
      // Reply keyboard is a separate message (Telegram allows one reply_markup per msg).
      try {
        await ctx.reply("Кнопки внизу: Управление AI · Панель.", {
          reply_markup: ownerReplyKeyboard(),
        });
      } catch {
        /* ignore keyboard setup failure */
      }
      return;
    }
    await startClientFlow(ctx, payload);
  });

  bot.command("orders", ownerCommand(async (ctx, ownerId) => {
    const raw = ctx.match?.toString().trim().toLowerCase() || "all";
    if (!["all", "payment", "booking", "customs", "physical"].includes(raw)) {
      await ctx.reply("Использование: /orders [all|payment|booking|customs|physical]");
      return;
    }
    const kind = raw as OrderKindFilter;
    const items = await loadOrdersForFilter(ownerId, kind, "all", reads.orders);
    await replyHtmlCard(
      ctx,
      buildOrdersView({
        kind,
        status: "all",
        page: 0,
        items,
        publicBaseUrl: cards.publicBaseUrl,
      })
    );
  }));

  bot.command("pending", ownerCommand(async (ctx, ownerId) => {
    const items = await loadPendingItems(ownerId, reads.orders);
    await replyHtmlCard(
      ctx,
      buildPendingView({
        items,
        page: 0,
        publicBaseUrl: cards.publicBaseUrl,
      })
    );
  }));

  bot.command("stuck", ownerCommand(async (ctx, ownerId) => {
    const report = await reads.stuck(ownerId, 30);
    await replyHtmlCard(
      ctx,
      buildStuckView({
        report,
        page: 0,
        publicBaseUrl: cards.publicBaseUrl,
      })
    );
  }));

  bot.command("digest", ownerCommand(async (ctx, ownerId) => {
    const weekly = ctx.match?.toString().trim().toLowerCase() === "weekly";
    const digest = await reads.digest(ownerId, weekly ? "weekly" : "daily");
    await replyHtmlCard(
      ctx,
      buildDigestView({
        digest,
        publicBaseUrl: cards.publicBaseUrl,
      })
    );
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
    await replyHtmlCard(
      ctx,
      buildDisputeView({
        dispute: d,
        assistantEnabled: writes.assistantEnabled,
        stopButtons: buttons,
        publicBaseUrl: cards.publicBaseUrl,
      })
    );
  }));

  bot.command("escalations", ownerCommand(async (ctx, ownerId) => {
    await handleEscalationsCommand(ctx, ownerId, aiEsc);
  }));
  bot.command("ai", ownerCommand(async (ctx, ownerId) => {
    await handleEscalationsCommand(ctx, ownerId, aiEsc);
  }));
  bot.command("esc", ownerCommand(async (ctx, ownerId) => {
    await handleEscalationsCommand(ctx, ownerId, aiEsc);
  }));
  bot.command("escalation", ownerCommand(async (ctx, ownerId) => {
    await handleEscalationCommand(ctx, ownerId, aiEsc);
  }));
  bot.command("ai_settings", ownerCommand(async (ctx, ownerId) => {
    await handleAiSettingsCommand(ctx, ownerId, aiEsc);
  }));
  // UX aliases with hyphen are not valid BotFather commands; expose underscore + message aliases below.
  bot.command("ai_rules", ownerCommand(async (ctx, ownerId) => {
    await handleAiRulesCommand(ctx, ownerId, aiRules);
  }));
  bot.command("rules", ownerCommand(async (ctx, ownerId) => {
    await handleAiRulesCommand(ctx, ownerId, aiRules);
  }));
  bot.command("ai_rule", ownerCommand(async (ctx, ownerId) => {
    await handleAiRuleCommand(ctx, ownerId, aiRules);
  }));
  bot.command("ai_test", ownerCommand(async (ctx, ownerId) => {
    await handleAiTestCommand(ctx, ownerId, aiRules);
  }));
  bot.command("ai_templates", ownerCommand(async (ctx, ownerId) => {
    await handleAiTemplatesCommand(ctx);
  }));
  bot.command("ai_audit", ownerCommand(async (ctx, ownerId) => {
    await handleAiAuditCommand(ctx, ownerId, aiEsc);
  }));

  bot.on("inline_query", async (ctx) => {
    await handleOwnerInlineQuery(ctx, ownerAllowlist, inlineSearch);
  });

  bot.on("callback_query:data", async (ctx) => {
    if (await handleMediaHandoffCallback(ctx, ownerAllowlist, mediaHandoffDeps)) return;
    if (await handleEscalationCallback(ctx, ownerAllowlist, aiEsc)) return;
    if (await handleRulesCallback(ctx, ownerAllowlist, aiRules)) return;
    if (await handleOwnerCardCallback(ctx, ownerAllowlist, cards)) return;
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
        await replyHtmlCard(
          c,
          buildStatusView({
            health,
            siteReady: ready,
            publicBaseUrl: cards.publicBaseUrl,
          })
        );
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
    const text = ctx.message.text;
    // Hyphen aliases from UX SoT (BotFather commands use underscores).
    if (isOwnerPrivateContext(ctx, ownerAllowlist) && text.startsWith("/")) {
      const cmd = text.slice(1).split(/[\s@]/)[0]?.toLowerCase() ?? "";
      const rest = text.replace(/^\/[A-Za-z0-9_-]+(@\w+)?\s*/, "");
      const ownerId = String(ctx.from!.id);
      const aliasMap: Record<string, () => Promise<void>> = {
        "ai-settings": () => handleAiSettingsCommand(ctx, ownerId, aiEsc),
        "ai-rules": () => handleAiRulesCommand(ctx, ownerId, aiRules),
        "ai-rule": () => {
          (ctx as { match?: string }).match = rest;
          return handleAiRuleCommand(ctx, ownerId, aiRules);
        },
        "ai-test": () => {
          (ctx as { match?: string }).match = rest;
          return handleAiTestCommand(ctx, ownerId, aiRules);
        },
        "ai-templates": () => handleAiTemplatesCommand(ctx),
        "ai-audit": () => {
          (ctx as { match?: string }).match = rest;
          return handleAiAuditCommand(ctx, ownerId, aiEsc);
        },
      };
      const run = aliasMap[cmd];
      if (run) {
        try {
          await run();
        } catch (err) {
          console.warn("[ownerCmd]", redactSecrets(err));
          await ctx.reply(ownerApiErrorText(err));
        }
        return;
      }
      if (text.trim() === "/cancel") {
        if (await handleEscalationTextFlow(ctx, ownerAllowlist, aiEsc, text)) return;
        if (await handleRulesTextFlow(ctx, ownerAllowlist, aiRules, text)) return;
      }
    }
    if (text.startsWith("/")) return;
    if (isOwnerPrivateContext(ctx, ownerAllowlist)) {
      const trimmed = text.trim();
      if (trimmed === OWNER_KB_AI) {
        await replyHtmlCard(ctx, buildAiControlView({ publicBaseUrl: cards.publicBaseUrl }));
        return;
      }
      if (trimmed === OWNER_KB_HOME) {
        let registered = false;
        try {
          registered = (await resolveOwnerChatId()) === String(ctx.chat?.id);
        } catch {
          registered = false;
        }
        await replyHtmlCard(
          ctx,
          buildOwnerHomeView({ registered, publicBaseUrl: cards.publicBaseUrl })
        );
        return;
      }
    }
    if (await handleEscalationTextFlow(ctx, ownerAllowlist, aiEsc, text)) return;
    if (await handleRulesTextFlow(ctx, ownerAllowlist, aiRules, text)) return;
    if (await handleTakedownReply(ctx, ownerAllowlist, moderation)) return;
    if (await ownerHandled(ctx, text)) return;
    await clientTurn(ctx, text);
  });

  bot.on("message:document", async (ctx) => {
    if (await handleRulesDocument(ctx, ownerAllowlist, aiRules)) return;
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
  // Always setWebhook so secret_token and allowed_updates stay applied after deploys.
  await bot.api.setWebhook(url, {
    drop_pending_updates: Boolean(opts.dropPending),
    secret_token: config.telegramWebhookSecret,
    allowed_updates: ["message", "callback_query", "inline_query"],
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
    const result = await handleUserTurn(session, text, {
      channel: "telegram",
      telegram_user_id: userId,
      // Telegram Bot API does not expose end-user IP to bots.
    });
    await ctx.reply(result.reply);
  } catch (err) {
    console.error("[telegram turn]", redactSecrets(err));
    await ctx.reply(
      "Something went wrong on my side. Please send that again in a moment."
    );
  }
}
