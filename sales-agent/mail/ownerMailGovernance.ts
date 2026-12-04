/**
 * Policy layer in front of corpMail for owner-confirmed outbound mail.
 * Transport stays in corpMail; this module decides whether a message may leave at all.
 */
import { createHash } from "node:crypto";
import { config } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import {
  kiniksSmtpConfigured,
  mailConfigured,
  sendCorpMail,
  validateCorpMailHeaders,
  type MailboxId,
} from "./corpMail.js";

export const OWNER_MAIL_SIGNOFF = "Symbolic Pleasures team";
export const OWNER_MAIL_DEFAULT_MAILBOX: MailboxId = "default";

const MAX_SUBJECT = 200;
const MAX_BODY = 2500;
const LINE_BREAK_RE = /[\r\n\u2028\u2029]/;
const BODY_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const SINGLE_ADDRESS_RE = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;

export type MailRefusal =
  | "disabled"
  | "mailbox_unknown"
  | "mailbox_not_configured"
  | "attachments_forbidden"
  | "invalid_recipient"
  | "multiple_recipients"
  | "header_injection"
  | "invalid_subject"
  | "invalid_body"
  | "denylist"
  | "rate_limited"
  | "quota_unavailable";

export type MailPolicy = {
  enabled: boolean;
  denyDomains: ReadonlySet<string>;
  denyAddresses: ReadonlySet<string>;
  hourlyLimit: number;
  dailyLimit: number;
};

export type OwnerMailRequest = {
  mailbox: unknown;
  to: unknown;
  subject: unknown;
  body: unknown;
  /** Present only so that any attempt to attach something is rejected explicitly. */
  attachments?: unknown;
  cc?: unknown;
  bcc?: unknown;
};

export function parseDenyList(csv: string): Pick<MailPolicy, "denyDomains" | "denyAddresses"> {
  const denyDomains = new Set<string>();
  const denyAddresses = new Set<string>();
  for (const raw of csv.split(/[\s,;]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry.includes("@")) denyAddresses.add(entry);
    else denyDomains.add(entry.replace(/^\.+/, ""));
  }
  return { denyDomains, denyAddresses };
}

export function currentMailPolicy(): MailPolicy {
  return {
    enabled: config.ownerMailEnabled,
    ...parseDenyList(config.ownerMailDeny),
    hourlyLimit: config.ownerMailHourlyLimit,
    dailyLimit: config.ownerMailDailyLimit,
  };
}

export function isKnownMailbox(value: unknown): value is MailboxId {
  return value === "kiniks" || value === "default";
}

export function mailboxConfigured(mailbox: MailboxId): boolean {
  return mailbox === "kiniks" ? kiniksSmtpConfigured() : mailConfigured();
}

/** Lowercase, trimmed address used for hashing and sending; rejects nothing by itself. */
export function normalizeAddress(raw: string): string {
  return raw.trim().toLowerCase();
}

/** sha256 over "mailbox|to|subject|body"; the subject must not contain "|" so fields stay unambiguous. */
export function mailContentHash(mailbox: string, to: string, subject: string, body: string): string {
  return createHash("sha256").update(`${mailbox}|${to}|${subject}|${body}`, "utf8").digest("hex");
}

export function sanitizeSubject(raw: string): string {
  return raw.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
}

export function normalizeBody(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function domainOf(address: string): string {
  const at = address.lastIndexOf("@");
  return at < 0 ? "" : address.slice(at + 1);
}

function hasValue(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/** Pure policy check; returns the first violated rule or null. */
export function checkMailRequest(req: OwnerMailRequest, policy: MailPolicy): MailRefusal | null {
  if (!policy.enabled) return "disabled";
  if (!isKnownMailbox(req.mailbox)) return "mailbox_unknown";
  if (hasValue(req.attachments)) return "attachments_forbidden";
  if (hasValue(req.cc) || hasValue(req.bcc)) return "multiple_recipients";

  if (typeof req.to !== "string") return "invalid_recipient";
  if (LINE_BREAK_RE.test(req.to)) return "header_injection";
  if (typeof req.subject !== "string") return "invalid_subject";
  if (LINE_BREAK_RE.test(req.subject)) return "header_injection";

  const to = req.to.trim();
  if (/[,;]/.test(to) || /\s/.test(to) || (to.match(/@/g)?.length ?? 0) > 1) {
    return "multiple_recipients";
  }
  if (!SINGLE_ADDRESS_RE.test(to) || to.length > 254) return "invalid_recipient";
  if (validateCorpMailHeaders({ to, subject: req.subject }) !== null) return "invalid_recipient";

  const subject = req.subject.trim();
  if (!subject || subject.length > MAX_SUBJECT) return "invalid_subject";

  if (typeof req.body !== "string") return "invalid_body";
  const body = req.body.trim();
  if (!body || body.length > MAX_BODY || BODY_CONTROL_RE.test(body)) return "invalid_body";

  const addr = normalizeAddress(to);
  if (policy.denyAddresses.has(addr)) return "denylist";
  const domain = domainOf(addr);
  for (const denied of policy.denyDomains) {
    if (domain === denied || domain.endsWith(`.${denied}`)) return "denylist";
  }
  return null;
}

export function refusalTextRu(code: MailRefusal | "send_failed" | "not_configured"): string {
  switch (code) {
    case "disabled":
      return "Отправка писем выключена (OWNER_MAIL_ENABLED=false).";
    case "mailbox_unknown":
      return "Неизвестный ящик отправителя.";
    case "mailbox_not_configured":
    case "not_configured":
      return "Ящик отправителя не настроен на сервере.";
    case "attachments_forbidden":
      return "Вложения запрещены.";
    case "invalid_recipient":
      return "Некорректный адрес получателя.";
    case "multiple_recipients":
      return "Разрешён ровно один получатель.";
    case "header_injection":
      return "Перевод строки в адресе или теме запрещён.";
    case "invalid_subject":
      return "Некорректная тема письма.";
    case "invalid_body":
      return "Некорректный текст письма.";
    case "denylist":
      return "Получатель в списке запрета.";
    case "rate_limited":
      return "Лимит писем исчерпан (час или сутки). Повтори позже.";
    case "quota_unavailable":
      return "Не удалось проверить лимит писем. Отправка отменена.";
    default:
      return "Письмо не отправлено: ошибка почтового провайдера.";
  }
}

/** Short non-sensitive error code for audit; provider messages are never forwarded. */
export function classifySendError(err: unknown): string {
  const text = err instanceof Error ? `${(err as { code?: string }).code ?? ""} ${err.message}` : String(err);
  if (/timeout|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|connect failed/i.test(text)) return "provider_unreachable";
  if (/auth|credential|535|401|403/i.test(text)) return "provider_auth";
  if (/reject|invalid|550|553|422|400/i.test(text)) return "provider_rejected";
  return "provider_error";
}

export type GovernedSendDeps = {
  policy?: MailPolicy;
  quota?: (bucketKey: string, limit: number, windowSeconds: number) => Promise<boolean>;
  send?: typeof sendCorpMail;
  configured?: (mailbox: MailboxId) => boolean;
};

export type GovernedSendResult =
  | { ok: true; messageId: string; provider: string }
  | { ok: false; error: MailRefusal | "send_failed" | "not_configured"; detail?: string };

/** Runs the policy, consumes the Postgres quota, then hands the message to the transport. */
export async function sendGovernedOwnerMail(
  req: OwnerMailRequest,
  deps: GovernedSendDeps = {}
): Promise<GovernedSendResult> {
  const policy = deps.policy ?? currentMailPolicy();
  const refusal = checkMailRequest(req, policy);
  if (refusal) return { ok: false, error: refusal };

  const mailbox = req.mailbox as MailboxId;
  if (!(deps.configured ?? mailboxConfigured)(mailbox)) {
    return { ok: false, error: "mailbox_not_configured" };
  }

  const quota = deps.quota ?? checkOwnerRateLimit;
  try {
    if (!(await quota("owner_mail:hour", policy.hourlyLimit, 3600))) {
      return { ok: false, error: "rate_limited" };
    }
    if (!(await quota("owner_mail:day", policy.dailyLimit, 86400))) {
      return { ok: false, error: "rate_limited" };
    }
  } catch {
    return { ok: false, error: "quota_unavailable" };
  }

  try {
    const sent = await (deps.send ?? sendCorpMail)({
      mailbox,
      to: normalizeAddress(req.to as string),
      subject: (req.subject as string).trim(),
      text: (req.body as string).trim(),
    });
    return { ok: true, messageId: sent.messageId, provider: sent.provider };
  } catch (err) {
    return { ok: false, error: "send_failed", detail: classifySendError(err) };
  }
}
