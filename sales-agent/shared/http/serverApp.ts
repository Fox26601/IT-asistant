import type { Hono } from "hono";
import {
  assertRuntimeConfig,
  config,
  useTelegramWebhook,
} from "../../config/env.js";
import {
  clearTelegramWebhook,
  createClientBot,
  mountTelegramWebhook,
  registerTelegramWebhook,
} from "../../messaging/telegram.js";
import { applyOwnerBotProfile } from "../../messaging/botProfile.js";
import { parseOwnerUserIds } from "../../config/env.js";
import { createWebApp } from "./webApp.js";
import { pollEscalationsOnce } from "../../sales-manager/escalationPoller.js";
import { rebuildFollowups } from "../../sales-manager/rebuildFollowups.js";
import {
  authorizeCronStrict,
  authorizeWebhookSecret,
  unauthorized,
} from "../security/webhookAuth.js";
import { sendOwnerPrivateText } from "../../messaging/ownerNotify.js";
import { fetchDigest, fetchStuck, fetchSupportSummary } from "../../owner-assistant/ownerApi.js";
import { formatSupportDigestLine } from "../../owner-assistant/supportDrafts.js";
import { runDigestCron, runStuckCron } from "../../owner-assistant/scheduler.js";
import { pgReminderStore } from "../../owner-assistant/stores.js";
import { getMeta, setMeta } from "../db/pg.js";
import { clientKey, rateLimit } from "../security/rateLimit.js";
import { redactSecrets, safeErrorDetail } from "../security/redact.js";

let telegramMounted = false;
let webhookRegisterPromise: Promise<void> | null = null;
let appSingleton: Hono | null = null;

/**
 * Full HTTP app for Vercel serverless and for the Node server.
 * Telegram long-poll is NOT started here — only webhook routes.
 * Keep construction sync and free of network I/O so /health stays fast.
 */
export function createServerApp(): Hono {
  if (appSingleton) return appSingleton;

  assertRuntimeConfig();

  const app = createWebApp();
  const bot = createClientBot();

  if (useTelegramWebhook() || config.isVercel) {
    mountTelegramWebhook(app, bot);
    telegramMounted = true;
  }

  /** Re-assert webhook URL (guards against a legacy host stealing setWebhook). */
  app.get("/cron/telegram-webhook", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    try {
      const result = await registerTelegramWebhook(bot);
      return c.json({
        ok: true,
        changed: result.changed,
        webhookUrl: `${config.publicBaseUrl}/telegram/webhook/…`,
      });
    } catch (err) {
      return c.json(
        {
          error: "set_webhook_failed",
          detail: safeErrorDetail(err),
        },
        502
      );
    }
  });

  app.get("/cron/escalations", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await pollEscalationsOnce();
    return c.json({ ok: true });
  });
  app.post("/cron/escalations", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await pollEscalationsOnce();
    return c.json({ ok: true });
  });

  /** One-shot cutover rebuild. Reads HornyFans followups; does not read Neon. */
  app.get("/cron/rebuild-followups", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    try {
      const result = await rebuildFollowups();
      return c.json({ ok: true, ...result });
    } catch (err) {
      console.error("[cron rebuild-followups]", redactSecrets(err));
      return c.json({ ok: false, error: "rebuild_failed" }, 502);
    }
  });
  app.post("/cron/rebuild-followups", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    try {
      const result = await rebuildFollowups();
      return c.json({ ok: true, ...result });
    } catch (err) {
      console.error("[cron rebuild-followups]", redactSecrets(err));
      return c.json({ ok: false, error: "rebuild_failed" }, 502);
    }
  });

  app.get("/cron/owner-digest", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    try {
      const result = await runDigestCron({
        now: new Date(),
        timeZone: config.ownerDigestTz,
        targetHour: config.ownerDigestHour,
        ownerTelegramId: config.ownerUserIds[0] ?? "",
        getMeta,
        setMeta,
        fetchDigest: (id, period) => fetchDigest(id, period),
        fetchSupportLine: async (id) => formatSupportDigestLine(await fetchSupportSummary(id)),
        send: sendOwnerPrivateText,
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      console.error("[cron owner-digest]", redactSecrets(err));
      return c.json({ ok: false, error: "digest_failed" }, 502);
    }
  });

  app.get("/cron/owner-stuck", async (c) => {
    if (!authorizeCronStrict(c)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    try {
      const result = await runStuckCron({
        nowMs: Date.now(),
        remindGapMs: config.ownerStuckRemindHours * 3_600_000,
        ownerTelegramId: config.ownerUserIds[0] ?? "",
        fetchStuck: (id, limit) => fetchStuck(id, limit),
        reminders: pgReminderStore,
        send: sendOwnerPrivateText,
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      console.error("[cron owner-stuck]", redactSecrets(err));
      return c.json({ ok: false, error: "stuck_failed" }, 502);
    }
  });

  app.post("/webhooks/setup-telegram", async (c) => {
    const rl = rateLimit(clientKey(c, "setup-telegram"), {
      limit: 5,
      windowMs: 60_000,
    });
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!authorizeWebhookSecret(c)) return unauthorized(c);
    if (!telegramMounted) {
      return c.json(
        {
          error: "webhook_route_missing",
          detail:
            "Set PUBLIC_BASE_URL to https://… so Telegram webhook mounts.",
        },
        503
      );
    }
    try {
      const result = await registerTelegramWebhook(bot);
      const profile = await applyOwnerBotProfile(bot, {
        publicBaseUrl: config.publicBaseUrl,
        ownerUserIds: parseOwnerUserIds(config.ownerUserIds.join(","), config.ownerUserId),
        enableInlineSettings: true,
      });
      const me = await bot.api.getMe();
      const info = await bot.api.getWebhookInfo();
      return c.json({
        ok: true,
        bot: me.username,
        path: "/telegram/webhook/…",
        publicBaseUrl: config.publicBaseUrl,
        webhookUrl: `${config.publicBaseUrl}/telegram/webhook/…`,
        changed: result.changed,
        botProfile: profile,
        telegramReportsUrl: info.url
          ? `${config.publicBaseUrl}/telegram/webhook/…`
          : null,
        pendingUpdateCount: info.pending_update_count,
        lastError: info.last_error_message
          ? redactSecrets(info.last_error_message)
          : null,
      });
    } catch (err) {
      console.error("[setup-telegram]", redactSecrets(err));
      return c.json(
        {
          error: "set_webhook_failed",
          detail: safeErrorDetail(err),
        },
        502
      );
    }
  });

  appSingleton = app;
  return app;
}

/** Fire-and-forget setWebhook (never block request path / cold start). */
export function ensureTelegramWebhookRegistered(): void {
  if (!useTelegramWebhook() && !config.isVercel) return;
  if (webhookRegisterPromise) return;
  webhookRegisterPromise = (async () => {
    try {
      await registerTelegramWebhook(botForLazyRegister());
    } catch (err) {
      console.error("[telegram] lazy setWebhook failed", redactSecrets(err));
    }
  })();
}

function botForLazyRegister(): ReturnType<typeof createClientBot> {
  return createClientBot();
}

export { clearTelegramWebhook, createClientBot, registerTelegramWebhook };
