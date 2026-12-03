const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Plain text for owner messages: strips control chars, masks leftover emails/phones, caps length. */
export function safeText(value: unknown, max = 80): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "string" ? value : String(value);
  text = text
    .replace(CONTROL_RE, " ")
    .replace(EMAIL_RE, (m) => maskEmail(m))
    .replace(PHONE_RE, (m) => maskPhone(m))
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Masks e-mails and phone numbers but keeps line structure; for multi-line model output. */
export function maskPii(value: string): string {
  return value
    .replace(CONTROL_RE, " ")
    .replace(EMAIL_RE, (m) => maskEmail(m))
    .replace(PHONE_RE, (m) => maskPhone(m));
}

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "***";
  return `***${digits.slice(-2)}`;
}

export function shortRef(value: unknown, keep = 8): string {
  const text = safeText(value, 120).replace(/[^A-Za-z0-9_-]/g, "");
  return text.length > keep ? text.slice(-keep) : text;
}

const ZERO_DECIMAL = new Set(["JPY", "KRW", "VND", "CLP"]);

export function formatMoney(minor: unknown, currency: unknown): string {
  const n = typeof minor === "number" ? minor : Number(minor);
  const cur = safeText(currency, 6).toUpperCase();
  if (!Number.isFinite(n)) return cur ? `? ${cur}` : "?";
  const major = ZERO_DECIMAL.has(cur) ? n : n / 100;
  const text = ZERO_DECIMAL.has(cur) ? String(major) : major.toFixed(2);
  return cur ? `${text} ${cur}` : text;
}

/** Accepts ISO-8601 timestamps only; anything else yields an empty string. */
export function safeIso(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(text) ? text : "";
}

export function escapeHtml(value: unknown): string {
  const raw = value === null || value === undefined ? "" : typeof value === "string" ? value : String(value);
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function htmlSafe(value: unknown, max = 80): string {
  return escapeHtml(safeText(value, max));
}

export function htmlCode(value: unknown, max = 80): string {
  const s = htmlSafe(value, max);
  return s ? `<code>${s}</code>` : "";
}

export function htmlSpoiler(value: unknown, max = 80): string {
  const s = htmlSafe(value, max);
  return s ? `<tg-spoiler>${s}</tg-spoiler>` : "";
}

export function htmlQuote(rawHtmlLines: string, expandable = false): string {
  if (!rawHtmlLines) return "";
  return expandable
    ? `<blockquote expandable>${rawHtmlLines}</blockquote>`
    : `<blockquote>${rawHtmlLines}</blockquote>`;
}

export const LINK_PREVIEW_OFF = { is_disabled: true } as const;

