import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadDotEnv() {
  const candidates = [
    resolve(process.cwd(), ".env"),
    resolve(process.cwd(), "sales-agent/.env"),
    resolve(import.meta.dirname, "../.env"),
  ];
  for (const envPath of candidates) {
    if (!existsSync(envPath)) continue;
    for (const line of readFileSync(envPath, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
    break;
  }
}

loadDotEnv();

function required(name: string, fallback = ""): string {
  return (process.env[name] ?? fallback).trim();
}

function isWeakSecret(value: string): boolean {
  const v = value.trim().toLowerCase();
  return !v || v === "change-me" || v === "your_webhook_secret" || v === "your_telegram_webhook_secret";
}

/** Keeps positive numeric ids only; the legacy single id is merged in. */
export function parseOwnerUserIds(csv: string, legacySingle = ""): string[] {
  const out: string[] = [];
  for (const raw of `${csv},${legacySingle}`.split(/[\s,;]+/)) {
    const id = raw.trim();
    if (/^[1-9][0-9]{0,14}$/.test(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export const config = {
  telegramToken: required("TELEGRAM_BOT_TOKEN"),
  ownerChatId: required("OWNER_TELEGRAM_CHAT_ID"),
  ownerUserId: required("TELEGRAM_OWNER_USER_ID"),
  /** Numeric Telegram user ids allowed to use the owner assistant (never @usernames). */
  ownerUserIds: parseOwnerUserIds(
    required("TELEGRAM_OWNER_USER_IDS"),
    required("TELEGRAM_OWNER_USER_ID")
  ),
  /** Dedicated secret for the site's /api/owner/* (no fallback to other secrets). */
  ownerApiSecret: required("OWNER_API_SECRET"),
  /** Verifies site → agent owner events (HMAC-SHA256 over "<unix>.<body>"). */
  ownerNotifyWebhookSecret: required("OWNER_NOTIFY_WEBHOOK_SECRET"),
  ownerNotifyWebhookSecretPrev: required("OWNER_NOTIFY_WEBHOOK_SECRET_PREV"),
  /** Render webhook signing secret (Svix "whsec_…"). */
  renderDeployWebhookSecret: required("RENDER_DEPLOY_WEBHOOK_SECRET"),
  /** Local time zone for the owner digest schedule. */
  ownerDigestTz: required("OWNER_DIGEST_TZ", "Asia/Jerusalem"),
  ownerDigestHour: Number(required("OWNER_DIGEST_HOUR", "9")) || 9,
  /** Minimum gap between repeated reminders for the same stuck item. */
  ownerStuckRemindHours: Number(required("OWNER_STUCK_REMIND_HOURS", "6")) || 6,
  /** Phase 2 write actions & callbacks gate; must be explicitly "true" to enable buttons and /pause. */
  ownerAssistantEnabled: required("OWNER_ASSISTANT_ENABLED", "false") === "true",
  /** Phase 3 kill-switch: owner-confirmed mail and support replies are sent only when explicitly "true". */
  ownerMailEnabled: required("OWNER_MAIL_ENABLED", "false") === "true",
  /** Phase 4A evidence renderer auth secret (X-Evidence-Renderer-Secret). */
  evidenceRendererSecret: required("EVIDENCE_RENDERER_SECRET"),
  /** Phase 4A: false (default) keeps dispute evidence previews blurred. */
  disputeEvidenceUnblurFrames: required("DISPUTE_EVIDENCE_UNBLUR_FRAMES", "false") === "true",
  /** Optional remote browser WS endpoint for rendering; serverless fallback works without it. */
  evidenceBrowserWsUrl: required("EVIDENCE_BROWSER_WS_URL"),
  /** Phase 4D: free-text read-only owner assistant (Gemini). Off unless explicitly "true". */
  ownerDialogueEnabled: required("OWNER_DIALOGUE_ENABLED", "false") === "true",
  /** Phase 4D: model-backed owner messages allowed per hour. */
  ownerDialogueHourlyLimit: Number(required("OWNER_DIALOGUE_HOURLY_LIMIT", "30")) || 30,
  /** Comma list; entries with "@" deny one address, others deny a whole domain. */
  ownerMailDeny: required("OWNER_MAIL_DENY_DOMAINS", "example-blocked.test"),
  ownerMailHourlyLimit: Number(required("OWNER_MAIL_HOURLY_LIMIT", "10")) || 10,
  ownerMailDailyLimit: Number(required("OWNER_MAIL_DAILY_LIMIT", "30")) || 30,
  botUsername: required("TELEGRAM_BOT_USERNAME"),
  telegramWebhookSecret:
    required("TELEGRAM_WEBHOOK_SECRET") ||
    required("WEBHOOK_SECRET", "change-me"),
  geminiApiKey: required("GEMINI_API_KEY"),
  geminiModel: required("GEMINI_MODEL", "gemini-2.5-flash"),
  port: Number(required("PORT", "3847")),
  webhookSecret: required("WEBHOOK_SECRET", "change-me"),
  /**
   * Public HTTPS origin of this agent (no trailing slash).
   * Vercel: https://<project>.vercel.app or custom domain.
   * Local: http://localhost:3847 → long polling (not webhook).
   */
  publicBaseUrl: required("PUBLIC_BASE_URL", "http://localhost:3847").replace(
    /\/$/,
    ""
  ),
  siteBaseUrl: required(
    "SITE_BASE_URL",
    "https://symbolicpleasures.com"
  ).replace(/\/$/, ""),
  /**
   * When true (default), Mini App tries HF GET /api/owner/creators/{id}.
   * On 404 / disabled / errors, falls back to pending-list fields for Обзор.
   */
  ownerCreatorDetailEnabled: required("OWNER_CREATOR_DETAIL_ENABLED", "true") === "true",
  /** Same secret as site SALES_AGENT_WEBHOOK_SECRET; falls back to WEBHOOK_SECRET. */
  siteWebhookSecret:
    required("SITE_WEBHOOK_SECRET") ||
    required("WEBHOOK_SECRET", "change-me"),
  googleClientId: required("GOOGLE_CLIENT_ID"),
  googleClientSecret: required("GOOGLE_CLIENT_SECRET"),
  googleRedirectUri: required(
    "GOOGLE_REDIRECT_URI",
    "http://localhost:3847/oauth/google/callback"
  ),
  googleRefreshToken: required("GOOGLE_REFRESH_TOKEN"),
  googleCalendarId: required("GOOGLE_CALENDAR_ID", "primary"),
  tz: required("TZ", "Europe/Kyiv"),
  allowMock: required("ALLOW_MOCK_INTEGRATIONS", "true") === "true",
  /**
   * Legacy local file dir (owner override fallback when Postgres unavailable).
   * Sessions/escalations use Postgres (DATABASE_URL / POSTGRES_URL).
   */
  dataDir: process.env.VERCEL
    ? "/tmp/sales-agent-data"
    : resolve(import.meta.dirname, "../data"),
  /** Postgres DSN for it_assistant (HornyFans). DATABASE_URL, else POSTGRES_URL. */
  databaseUrl: required("DATABASE_URL") || required("POSTGRES_URL"),
  /** True when running on Vercel serverless (no long-poll / no setInterval poller). */
  isVercel: Boolean(process.env.VERCEL),
  /** Protects /cron/* (Vercel Cron Authorization: Bearer CRON_SECRET). */
  cronSecret: required("CRON_SECRET"),
  /**
   * Resend HTTP. Unused while RESEND_API_KEY is unset.
   * Resend From is MAIL_FROM. When MAIL_FROM is unset, From falls back to SMTP_FROM.
   * Bare address only, never SMTP_FROM_NAME.
   */
  resendApiKey: required("RESEND_API_KEY"),
  /** Default mailbox SMTP (SMTP_*). From is SMTP_FROM. */
  smtpHost: required("SMTP_HOST"),
  smtpPort: Number(required("SMTP_PORT", "587")) || 587,
  smtpUser: required("SMTP_USER"),
  smtpPassword: required("SMTP_PASSWORD"),
  /** Default mailbox From. Bare address only; no display-name / SMTP_FROM_NAME. */
  smtpFrom: required("SMTP_FROM"),
  /** auto | starttls | ssl | plain — empty = auto (465→ssl, else starttls) */
  smtpTlsMode: required("SMTP_TLS_MODE", "auto").toLowerCase(),
  /**
   * Second corp mailbox (KINIKS_SMTP_FROM), SMTP only. Selected with mailbox=kiniks.
   * Does not replace SMTP_*. Bare From. No display name.
   */
  kiniksSmtpHost: required("KINIKS_SMTP_HOST"),
  kiniksSmtpPort: Number(required("KINIKS_SMTP_PORT", "465")) || 465,
  kiniksSmtpTlsMode: required("KINIKS_SMTP_TLS_MODE", "ssl").toLowerCase(),
  kiniksSmtpUser: required("KINIKS_SMTP_USER"),
  kiniksSmtpPassword: required("KINIKS_SMTP_PASSWORD"),
  kiniksSmtpFrom: required("KINIKS_SMTP_FROM"),
  /**
   * Resend From, and default-mailbox From when MAIL_FROM is unset.
   * MAIL_FROM is unused while Resend is unset. Bare address only.
   * Falls back to SMTP_FROM. Do not set SMTP_FROM_NAME.
   */
  mailFrom: required("MAIL_FROM") || required("SMTP_FROM"),
};

/**
 * Production HTTPS URL → Telegram webhook.
 * Vercel always uses webhook (long-poll cannot run on serverless).
 * Localhost → long polling (Node process only).
 */
export function useTelegramWebhook(): boolean {
  if (config.isVercel) return true;
  const base = config.publicBaseUrl.toLowerCase();
  if (!base.startsWith("https://")) return false;
  if (base.includes("localhost") || base.includes("127.0.0.1")) return false;
  return true;
}

/** Path secret segment — keep TELEGRAM_WEBHOOK_SECRET long/random; never commit real value. */
export function telegramWebhookPath(): string {
  return `/telegram/webhook/${config.telegramWebhookSecret}`;
}

export function telegramWebhookUrl(): string {
  return `${config.publicBaseUrl}${telegramWebhookPath()}`;
}

/**
 * PUBLIC_BASE_URL rules for deploy:
 * - No trailing slash
 * - Production: https://… (Vercel *.vercel.app or custom host)
 * - Local long-poll: http://localhost:<PORT>
 */
export function assertPublicBaseUrl(): void {
  const base = config.publicBaseUrl;
  if (!base) {
    throw new Error("PUBLIC_BASE_URL is required");
  }
  if (base.endsWith("/")) {
    throw new Error("PUBLIC_BASE_URL must not end with /");
  }
  if (config.isVercel || useTelegramWebhook()) {
    if (!/^https:\/\//i.test(base)) {
      throw new Error(
        "PUBLIC_BASE_URL must be https://… on Vercel / webhook mode (no trailing slash)"
      );
    }
    if (/localhost|127\.0\.0\.1/i.test(base)) {
      throw new Error(
        "PUBLIC_BASE_URL cannot be localhost when Telegram webhook mode is required"
      );
    }
  }
}

export function assertRuntimeConfig() {
  const missing: string[] = [];
  if (!config.telegramToken) missing.push("TELEGRAM_BOT_TOKEN");
  if (!config.geminiApiKey) missing.push("GEMINI_API_KEY");
  if (missing.length) {
    throw new Error(
      `Missing required env: ${missing.join(", ")}. Copy sales-agent/.env.example → .env`
    );
  }

  const prodLike = config.isVercel || useTelegramWebhook();
  if (prodLike) {
    const weak: string[] = [];
    if (isWeakSecret(config.webhookSecret)) weak.push("WEBHOOK_SECRET");
    if (isWeakSecret(config.telegramWebhookSecret)) {
      weak.push("TELEGRAM_WEBHOOK_SECRET");
    }
    if (isWeakSecret(config.cronSecret)) weak.push("CRON_SECRET");
    if (weak.length) {
      throw new Error(
        `Weak/placeholder secrets in production: ${weak.join(", ")}. Set long random values in Vercel env.`
      );
    }
    assertPublicBaseUrl();
  }
}
