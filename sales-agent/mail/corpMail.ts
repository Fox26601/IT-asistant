import nodemailer from "nodemailer";
import { config } from "../config/env.js";

export const MAILBOXES = ["default", "kiniks"] as const;
export type MailboxId = (typeof MAILBOXES)[number];

export type CorpMailPayload = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  /** Absent means the default mailbox: SMTP_FROM via SMTP_*. Resend is used only when configured. */
  mailbox?: MailboxId;
};

/** Absent or blank selects default. Any other value is rejected. */
export function resolveMailbox(
  raw: unknown
): { ok: true; mailbox: MailboxId } | { ok: false } {
  if (raw == null) return { ok: true, mailbox: "default" };
  if (typeof raw !== "string") return { ok: false };
  const value = raw.trim();
  if (!value) return { ok: true, mailbox: "default" };
  if (value === "default" || value === "kiniks") {
    return { ok: true, mailbox: value };
  }
  return { ok: false };
}

const SINGLE_ADDRESS_RE = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;
const LINE_BREAK_RE = /[\r\n\u2028\u2029]/;
const MAX_ADDRESS_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 300;

/** Returns an error code, or null when recipient and header fields are safe. */
export function validateCorpMailHeaders(
  payload: Pick<CorpMailPayload, "to" | "subject" | "replyTo">
): string | null {
  const to = payload.to.trim();
  if (LINE_BREAK_RE.test(payload.to) || !SINGLE_ADDRESS_RE.test(to) || to.length > MAX_ADDRESS_LENGTH) {
    return "invalid_recipient";
  }
  if (LINE_BREAK_RE.test(payload.subject) || payload.subject.trim().length > MAX_SUBJECT_LENGTH) {
    return "invalid_subject";
  }
  const rawReplyTo: unknown = payload.replyTo;
  if (rawReplyTo !== undefined && rawReplyTo !== null && rawReplyTo !== "") {
    if (typeof rawReplyTo !== "string" || LINE_BREAK_RE.test(rawReplyTo)) {
      return "invalid_reply_to";
    }
    const replyTo = rawReplyTo.trim();
    if (!SINGLE_ADDRESS_RE.test(replyTo) || replyTo.length > MAX_ADDRESS_LENGTH) {
      return "invalid_reply_to";
    }
  }
  return null;
}

export type MailProvider = "resend" | "smtp";

export function resendConfigured(): boolean {
  return Boolean(config.resendApiKey && config.mailFrom);
}

export function smtpConfigured(): boolean {
  return Boolean(
    config.smtpHost &&
      config.smtpUser &&
      config.smtpPassword &&
      config.smtpFrom
  );
}

/** Prefer Resend HTTP when keyed; SMTP remains fallback. */
export function mailConfigured(): boolean {
  return resendConfigured() || smtpConfigured();
}

export function preferredMailProvider(): MailProvider | null {
  if (resendConfigured()) return "resend";
  if (smtpConfigured()) return "smtp";
  return null;
}

export function mailStatus() {
  const provider = preferredMailProvider();
  return {
    configured: mailConfigured(),
    provider,
    from: config.mailFrom || null,
    resend: {
      configured: resendConfigured(),
      hasApiKey: Boolean(config.resendApiKey),
    },
    smtp: {
      configured: smtpConfigured(),
      host: config.smtpHost || null,
      port: config.smtpPort,
      user: config.smtpUser || null,
      from: config.smtpFrom || null,
      tlsMode: config.smtpTlsMode,
    },
    kiniks: {
      configured: kiniksSmtpConfigured(),
      host: config.kiniksSmtpHost || null,
      port: config.kiniksSmtpPort,
      user: config.kiniksSmtpUser || null,
      from: config.kiniksSmtpFrom || null,
      tlsMode: config.kiniksSmtpTlsMode,
    },
  };
}

export function kiniksSmtpConfigured(): boolean {
  return Boolean(
    config.kiniksSmtpHost &&
      config.kiniksSmtpUser &&
      config.kiniksSmtpPassword &&
      config.kiniksSmtpFrom
  );
}

/** @deprecated use mailStatus — kept for older smoke scripts */
export function smtpStatus() {
  const m = mailStatus();
  return {
    configured: m.configured,
    provider: m.provider,
    host: m.smtp.host,
    port: m.smtp.port,
    user: m.smtp.user,
    from: m.from,
    tlsMode: m.smtp.tlsMode,
    resend: m.resend.configured,
  };
}

type SmtpSettings = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  tlsMode: string;
};

function tlsSecure(tlsMode: string, port: number): boolean {
  if (tlsMode === "ssl") return true;
  if (tlsMode === "starttls" || tlsMode === "plain") return false;
  return port === 465;
}

function defaultSmtpSettings(): SmtpSettings {
  return {
    host: config.smtpHost,
    port: config.smtpPort,
    user: config.smtpUser,
    password: config.smtpPassword,
    from: config.smtpFrom,
    tlsMode: config.smtpTlsMode,
  };
}

function kiniksSmtpSettings(): SmtpSettings {
  return {
    host: config.kiniksSmtpHost,
    port: config.kiniksSmtpPort,
    user: config.kiniksSmtpUser,
    password: config.kiniksSmtpPassword,
    from: config.kiniksSmtpFrom,
    tlsMode: config.kiniksSmtpTlsMode,
  };
}

async function sendViaResend(payload: CorpMailPayload): Promise<{
  messageId: string;
  provider: "resend";
}> {
  const to = payload.to.trim();
  const subject = payload.subject.trim();
  const text = payload.text.trim();
  const from = config.mailFrom;
  const replyTo = payload.replyTo?.trim() || from;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
      reply_to: replyTo,
    }),
  });

  const body = (await res.json().catch(() => ({}))) as {
    id?: string;
    message?: string;
    name?: string;
    error?: { message?: string };
  };

  if (!res.ok) {
    const detail =
      body.error?.message ||
      body.message ||
      body.name ||
      JSON.stringify(body) ||
      res.statusText;
    throw new Error(`Resend send failed (${res.status}): ${detail}`);
  }

  return { messageId: String(body.id || ""), provider: "resend" };
}

async function sendViaSmtp(
  payload: CorpMailPayload,
  settings: SmtpSettings,
  suggestResend: boolean
): Promise<{
  messageId: string;
  provider: "smtp";
}> {
  const to = payload.to.trim();
  const subject = payload.subject.trim();
  const text = payload.text.trim();

  const transporter = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: tlsSecure(settings.tlsMode, settings.port),
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
    auth: {
      user: settings.user,
      pass: settings.password,
    },
  });

  try {
    const info = await transporter.sendMail({
      from: settings.from,
      to,
      subject,
      text,
      replyTo: payload.replyTo?.trim() || settings.from,
    });
    return { messageId: String(info.messageId || ""), provider: "smtp" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code || "")
        : "";
    if (
      code === "ETIMEDOUT" ||
      /timeout|ETIMEDOUT|ECONNREFUSED/i.test(msg)
    ) {
      const hint = suggestResend
        ? " Serverless hosts often block outbound SMTP (25/465/587) — set RESEND_API_KEY and use Resend HTTP instead."
        : "";
      throw new Error(
        `SMTP connect failed (${settings.host}:${settings.port}, ${code || msg}).${hint} Original: ${msg}`
      );
    }
    throw err;
  }
}

export async function sendCorpMail(payload: CorpMailPayload): Promise<{
  messageId: string;
  provider: MailProvider;
}> {
  const to = payload.to.trim();
  const subject = payload.subject.trim();
  const text = payload.text.trim();
  if (!to || !subject || !text) {
    throw new Error("to, subject, and text are required");
  }
  const headerError = validateCorpMailHeaders(payload);
  if (headerError) throw new Error(headerError);

  const mailbox = payload.mailbox ?? "default";
  if (mailbox === "kiniks") {
    if (!kiniksSmtpConfigured()) {
      throw new Error(
        "Kiniks SMTP not configured. Set KINIKS_SMTP_HOST, KINIKS_SMTP_PORT, KINIKS_SMTP_TLS_MODE, KINIKS_SMTP_USER, KINIKS_SMTP_PASSWORD, KINIKS_SMTP_FROM."
      );
    }
    return sendViaSmtp(payload, kiniksSmtpSettings(), false);
  }

  if (!mailConfigured()) {
    throw new Error(
      "Mail not configured. Prefer RESEND_API_KEY + MAIL_FROM (or SMTP_FROM). SMTP_* remains a fallback."
    );
  }

  if (resendConfigured()) {
    return sendViaResend(payload);
  }
  return sendViaSmtp(payload, defaultSmtpSettings(), true);
}
