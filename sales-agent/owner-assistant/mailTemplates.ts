import type { MailboxId } from "../mail/corpMail.js";
import {
  OWNER_MAIL_DEFAULT_MAILBOX,
  OWNER_MAIL_SIGNOFF,
  normalizeBody,
  sanitizeSubject,
} from "../mail/ownerMailGovernance.js";
import { shortRef } from "./textSafety.js";

export const MAIL_ORDER_KINDS = ["payment", "booking", "customs", "physical"] as const;
export type MailOrderKind = (typeof MAIL_ORDER_KINDS)[number];

const KIND_CODE: Record<MailOrderKind, string> = {
  payment: "p",
  booking: "b",
  customs: "c",
  physical: "f",
};

export function kindFromCode(code: string): MailOrderKind | null {
  for (const [kind, c] of Object.entries(KIND_CODE)) if (c === code) return kind as MailOrderKind;
  return null;
}

export function kindCode(kind: string): string | null {
  return (KIND_CODE as Record<string, string>)[kind] ?? null;
}

export function isMailOrderKind(value: string): value is MailOrderKind {
  return (MAIL_ORDER_KINDS as readonly string[]).includes(value);
}

export const ORDER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type MailTemplateId = "u" | "s" | "d" | "t";

type Template = { label: string; subject: string; text: (ref: string) => string };

export const MAIL_TEMPLATES: Record<MailTemplateId, Template> = {
  u: {
    label: "Статус заказа",
    subject: "An update on your order",
    text: (ref) =>
      `This is a quick update on your order${ref ? ` (ref ${ref})` : ""}. We are working on it and will let you know as soon as there is news.\n\nIf you have any questions, just reply to this email.`,
  },
  s: {
    label: "Заказ отправлен",
    subject: "Your order is on its way",
    text: (ref) =>
      `Good news: your order${ref ? ` (ref ${ref})` : ""} has been shipped.\n\nIf anything looks off when it arrives, just reply to this email and we will sort it out.`,
  },
  d: {
    label: "Задержка",
    subject: "A short delay with your order",
    text: (ref) =>
      `We wanted to let you know that your order${ref ? ` (ref ${ref})` : ""} is taking a little longer than planned. Thank you for your patience; we will get back to you as soon as it moves.\n\nIf you have any questions, just reply to this email.`,
  },
  t: {
    label: "Спасибо",
    subject: "Thank you for your order",
    text: (ref) =>
      `Thank you for your order${ref ? ` (ref ${ref})` : ""}. We really appreciate it.\n\nIf you need anything, just reply to this email.`,
  },
};

export function isTemplateId(value: string): value is MailTemplateId {
  return value === "u" || value === "s" || value === "d" || value === "t";
}

export function templateContent(id: MailTemplateId, orderId: string): { subject: string; text: string } {
  const t = MAIL_TEMPLATES[id];
  return { subject: t.subject, text: t.text(shortRef(orderId, 8)) };
}

/** Greeting and the team sign-off are part of the template; free text never supplies a personal name. */
export function composeMailBody(text: string): string {
  const signoff = new RegExp(`\\n*${OWNER_MAIL_SIGNOFF}\\s*$`, "i");
  const core = normalizeBody(text).replace(signoff, "").trim();
  return `Hello,\n\n${core}\n\n${OWNER_MAIL_SIGNOFF}`;
}

const SUBJECT_LINE_RE = /^(?:тема|subject)\s*:\s*(.+)$/i;

/** Splits an optional first line "Тема: …" from the message text. */
export function splitSubject(raw: string): { subject?: string; text: string } {
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  const nl = normalized.indexOf("\n");
  const first = nl === -1 ? normalized : normalized.slice(0, nl);
  const m = SUBJECT_LINE_RE.exec(first.trim());
  if (!m) return { text: normalized };
  const subject = sanitizeSubject(m[1]);
  return { subject: subject || undefined, text: nl === -1 ? "" : normalized.slice(nl + 1).trim() };
}

export type MailCommand =
  | { kind: "help" }
  | { kind: "invalid" }
  | {
      kind: "order";
      orderKind: MailOrderKind;
      orderId: string;
      mailbox: MailboxId;
      subject?: string;
      text: string;
    }
  | { kind: "external"; to: string; mailbox: MailboxId; subject?: string; text: string };

const MAILBOX_WORDS: Record<string, MailboxId> = {
  kiniks: "kiniks",
  gmail: "default",
  default: "default",
};

/**
 * /mail <kind> <order_id> [kiniks|gmail] [text]
 * /mail to <address> [kiniks|gmail] <text>
 */
export function parseMailArgs(raw: string): MailCommand {
  const input = raw.replace(/\r\n?/g, "\n").trim();
  if (!input) return { kind: "help" };
  const m = /^(\S+)\s+(\S+)(?:[ \t]+(kiniks|gmail|default)(?=\s|$))?(?:\s+([\s\S]+))?$/i.exec(input);
  if (!m) return { kind: "invalid" };
  const [, first, second, mailboxWord, rest = ""] = m;
  const mailbox = mailboxWord ? MAILBOX_WORDS[mailboxWord.toLowerCase()] : OWNER_MAIL_DEFAULT_MAILBOX;
  const { subject, text } = splitSubject(rest);

  if (first.toLowerCase() === "to") {
    if (!text) return { kind: "invalid" };
    return { kind: "external", to: second.trim().toLowerCase(), mailbox, subject, text };
  }
  const orderKind = first.toLowerCase();
  if (!isMailOrderKind(orderKind) || !ORDER_ID_RE.test(second)) return { kind: "invalid" };
  return { kind: "order", orderKind, orderId: second, mailbox, subject, text };
}

export const MAIL_USAGE = [
  "Письмо клиенту заказа (по умолчанию SMTP_FROM, личный Gmail, нужно отдельное подтверждение):",
  "/mail <payment|booking|customs|physical> <id заказа> [текст]",
  "Без текста — выбор шаблона. Первая строка «Тема: …» задаёт тему.",
  "Ящик kiniks только явно (KINIKS_SMTP_FROM): /mail <вид> <id> kiniks <текст>",
  "Сторонний адрес (доп. подтверждение): /mail to <адрес> [kiniks] <текст>",
  "Вложений нет. Подпись: Symbolic Pleasures team.",
].join("\n");
