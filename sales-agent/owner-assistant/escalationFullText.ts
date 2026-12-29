/**
 * Single mapping point for the owner Mini App full-text drawer.
 *
 * HornyFans owner detail, once HOR-125 lands, is expected to add:
 * - request_text: full stored visitor request
 * - model_reply: full stored model reply shown to the visitor
 *
 * Until those fields exist, the request is the longest stored request field
 * already returned by the owner API (question, context_excerpt, context_messages).
 * The model reply is taken only from a dedicated reply field or from assistant
 * lines already stored in the excerpt. proposed_answer is the operator draft
 * and is not treated as the visitor-facing model reply.
 */
import type { AiEscalation } from "./aiOwnerApi.js";

export const HF_FULL_REQUEST_FIELDS = ["request_text", "full_request", "visitor_request"] as const;
export const HF_FULL_REPLY_FIELDS = ["model_reply", "full_reply", "reply_text"] as const;

export const MODEL_REPLY_MISSING = "Ответ модели не сохранён";

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const LOGIN_KV_RE =
  /("?(?:creator_)?(?:buyer_)?(?:customer_)?(?:user_)?(?:email|login|username)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;
const PASSWORD_KV_RE =
  /("?(?:password_hash|passwd_hash|password|passwd|pwd)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;
const BCRYPT_RE = /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/g;
const ARGON_RE = /\$argon2(?:id|i|d)\$[^\s]+/g;

const PII_KEYS = new Set([
  "buyer_email",
  "customer_email",
  "email",
  "login",
  "username",
  "password",
  "password_hash",
  "passwd",
  "resolved_by_email",
  "telegram_user_id",
  "client_ip",
  "fingerprint_hash",
]);

export type EscalationFullText = {
  full_request: string;
  full_reply: string;
  model_reply_stored: boolean;
};

export type MiniAppEscalation = Omit<AiEscalation, "resolved_by_email"> & EscalationFullText;

export function scrubOwnerEscalationText(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "string" ? value : String(value);
  text = text
    .replace(LOGIN_KV_RE, "$1[redacted]")
    .replace(PASSWORD_KV_RE, "$1[redacted]")
    .replace(EMAIL_RE, "[redacted]")
    .replace(BCRYPT_RE, "[redacted]")
    .replace(ARGON_RE, "[redacted]");
  return text;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function firstNonEmpty(raw: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

function longestText(values: string[]): string {
  let best = "";
  for (const value of values) {
    if (value.length > best.length) best = value;
  }
  return best;
}

export function formatContextMessages(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (!Array.isArray(raw)) return "";
  const lines: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      lines.push(item);
      continue;
    }
    const row = asRecord(item);
    const role = typeof row.role === "string" ? row.role.trim() : "";
    const content =
      typeof row.content === "string"
        ? row.content
        : typeof row.text === "string"
          ? row.text
          : "";
    if (!content) continue;
    lines.push(role ? `${role}: ${content}` : content);
  }
  return lines.join("\n");
}

export function assistantReplyFromExcerpt(excerpt: string): string {
  const replies: string[] = [];
  for (const line of excerpt.split(/\r?\n/)) {
    const match = /^(assistant|model)\s*:\s*(.*)$/i.exec(line.trim());
    if (match && match[2].trim()) replies.push(match[2]);
  }
  return replies.join("\n\n");
}

export function mapOwnerEscalationFullText(raw: unknown): EscalationFullText {
  const rec = asRecord(raw);
  const dedicatedRequest = scrubOwnerEscalationText(firstNonEmpty(rec, HF_FULL_REQUEST_FIELDS));
  const question = scrubOwnerEscalationText(rec.question);
  const excerpt = scrubOwnerEscalationText(rec.context_excerpt);
  const messages = scrubOwnerEscalationText(formatContextMessages(rec.context_messages));
  const full_request = dedicatedRequest || longestText([question, excerpt, messages]);

  const dedicatedReply = scrubOwnerEscalationText(firstNonEmpty(rec, HF_FULL_REPLY_FIELDS));
  const storedExcerpt = typeof rec.context_excerpt === "string" ? rec.context_excerpt : "";
  const excerptReply = scrubOwnerEscalationText(assistantReplyFromExcerpt(storedExcerpt));
  const full_reply = dedicatedReply || excerptReply;
  return {
    full_request,
    full_reply,
    model_reply_stored: Boolean(full_reply),
  };
}

function scrubEscalationFields(esc: AiEscalation): AiEscalation {
  return {
    ...esc,
    question: scrubOwnerEscalationText(esc.question),
    topic: scrubOwnerEscalationText(esc.topic),
    context_excerpt: scrubOwnerEscalationText(esc.context_excerpt),
    proposed_answer: scrubOwnerEscalationText(esc.proposed_answer),
    answer_text: scrubOwnerEscalationText(esc.answer_text),
    request_text: esc.request_text ? scrubOwnerEscalationText(esc.request_text) : esc.request_text,
    model_reply: esc.model_reply ? scrubOwnerEscalationText(esc.model_reply) : esc.model_reply,
  };
}

/** Mini App payload: mapped full text, PII fields removed. */
export function presentMiniAppEscalation(esc: AiEscalation): MiniAppEscalation {
  const mapped = mapOwnerEscalationFullText(esc);
  const scrubbed = scrubEscalationFields(esc);
  const out: Record<string, unknown> = { ...scrubbed, ...mapped };
  for (const key of PII_KEYS) delete out[key];
  delete out.resolved_by_email;
  return out as MiniAppEscalation;
}
