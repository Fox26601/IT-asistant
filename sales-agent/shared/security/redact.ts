/** Environment variables whose values are secrets; each is masked by name pattern and by its live value. */
export const SECRET_ENV_NAMES = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "GEMINI_API_KEY",
  "WEBHOOK_SECRET",
  "SITE_WEBHOOK_SECRET",
  "SALES_AGENT_WEBHOOK_SECRET",
  "CRON_SECRET",
  "SMTP_PASSWORD",
  "KINIKS_SMTP_PASSWORD",
  "RESEND_API_KEY",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REFRESH_TOKEN",
  "OWNER_API_SECRET",
  "OWNER_API_SECRET_PREV",
  "OWNER_NOTIFY_WEBHOOK_SECRET",
  "OWNER_NOTIFY_WEBHOOK_SECRET_PREV",
  "OWNER_ACTION_SIGNING_SECRET",
  "EVIDENCE_RENDERER_SECRET",
  "EVIDENCE_VIEW_SIGNING_SECRET",
  "RENDER_DEPLOY_WEBHOOK_SECRET",
  "GSC_SERVICE_ACCOUNT_JSON",
  "DATABASE_URL",
  "POSTGRES_URL",
  "EVIDENCE_BROWSER_WS_URL",
] as const;

const MIN_SECRET_VALUE_LENGTH = 8;

/** Patterns that must never appear in logs or error responses. */
const SECRET_PATTERNS: RegExp[] = [
  /bot\d{6,}:[A-Za-z0-9_-]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /re_[A-Za-z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /x-webhook-secret["'\s:=]+[^\s"',]+/gi,
  /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/gi,
  /TELEGRAM_BOT_TOKEN["'\s:=]+[^\s"',]+/gi,
  /GEMINI_API_KEY["'\s:=]+[^\s"',]+/gi,
  /WEBHOOK_SECRET["'\s:=]+[^\s"',]+/gi,
  /CRON_SECRET["'\s:=]+[^\s"',]+/gi,
  /SMTP_PASSWORD["'\s:=]+[^\s"',]+/gi,
  /KINIKS_SMTP_PASSWORD["'\s:=]+[^\s"',]+/gi,
  /GOOGLE_CLIENT_SECRET["'\s:=]+[^\s"',]+/gi,
  /GOOGLE_REFRESH_TOKEN["'\s:=]+[^\s"',]+/gi,
  /RESEND_API_KEY["'\s:=]+[^\s"',]+/gi,
  /OWNER_API_SECRET(?:_PREV)?["'\s:=]+[^\s"',]+/gi,
  /OWNER_NOTIFY_WEBHOOK_SECRET(?:_PREV)?["'\s:=]+[^\s"',]+/gi,
  /OWNER_ACTION_SIGNING_SECRET["'\s:=]+[^\s"',]+/gi,
  /EVIDENCE_RENDERER_SECRET["'\s:=]+[^\s"',]+/gi,
  /EVIDENCE_VIEW_SIGNING_SECRET["'\s:=]+[^\s"',]+/gi,
  /EVIDENCE_BROWSER_WS_URL["'\s:=]+[^\s"',]+/gi,
  /RENDER_DEPLOY_WEBHOOK_SECRET["'\s:=]+[^\s"',]+/gi,
  /GSC_SERVICE_ACCOUNT_JSON["'\s:=]+[^\s"',]+/gi,
  /(?:DATABASE_URL|POSTGRES_URL)["'\s:=]+[^\s"',]+/gi,
  /x-owner-(?:api-secret|signature)["'\s:=]+[^\s"',]+/gi,
  /x-evidence-renderer-secret["'\s:=]+[^\s"',]+/gi,
  /whsec_[A-Za-z0-9+/=_-]{8,}/g,
  /\boa:[A-Za-z0-9_-]{12,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /"private_key(?:_id)?"\s*:\s*"[^"]*"/g,
  /\beyJ[A-Za-z0-9_-]{40,}(?:\.[A-Za-z0-9_-]+){0,2}/g,
];

function maskLiveSecretValues(text: string): string {
  let out = text;
  for (const name of SECRET_ENV_NAMES) {
    const value = (process.env[name] ?? "").trim();
    if (value.length >= MIN_SECRET_VALUE_LENGTH && out.includes(value)) {
      out = out.split(value).join("[REDACTED]");
    }
  }
  return out;
}

export function redactSecrets(input: unknown): string {
  let text =
    typeof input === "string"
      ? input
      : input instanceof Error
        ? `${input.name}: ${input.message}`
        : String(input);
  text = maskLiveSecretValues(text);
  for (const re of SECRET_PATTERNS) {
    text = text.replace(re, "[REDACTED]");
  }
  // Telegram file URLs embed the bot token in the path.
  text = text.replace(
    /https?:\/\/api\.telegram\.org\/file\/bot[^/\s]+/gi,
    "https://api.telegram.org/file/bot[REDACTED]"
  );
  return text;
}

export function safeErrorDetail(err: unknown): string {
  return redactSecrets(err instanceof Error ? err.message : String(err));
}
