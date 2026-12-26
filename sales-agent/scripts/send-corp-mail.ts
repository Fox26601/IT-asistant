/**
 * Send one corp email.
 * Default mailbox: omit --mailbox, or pass --mailbox default. From is SMTP_FROM via SMTP_*.
 * Second mailbox: --mailbox kiniks. From is KINIKS_SMTP_FROM.
 * MAIL_FROM is the Resend From only, and is unused while Resend is unset.
 *
 * Usage:
 *   npx tsx scripts/send-corp-mail.ts --to ADDR --subject "..." --body-file path.md
 *   npx tsx scripts/send-corp-mail.ts --to ADDR --subject "..." --body-file path.md --attach-resume
 *   npx tsx scripts/send-corp-mail.ts --to ADDR --subject "..." --body-file path.md --attach path.pdf
 *   npx tsx scripts/send-corp-mail.ts --to ADDR --subject "..." --body-file path.md --dry-run
 *
 * Or pipe text on stdin when --body-file is omitted.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "../config/env.js";
import {
  sendCorpMail,
  mailConfigured,
  mailStatus,
  kiniksSmtpConfigured,
  resolveMailbox,
  type CorpMailAttachment,
} from "../mail/corpMail.js";
import {
  RESUME_PDF_FILENAME,
  ResumePdfError,
  downloadResumePdf,
  loadPdfAttachmentFromPath,
  sha256Hex,
} from "../mail/resumePdf.js";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  if (i === -1) return undefined;
  return process.argv[i + 1];
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const to = (argValue("--to") || "").trim();
  const subject = (argValue("--subject") || "").trim();
  const bodyFile = argValue("--body-file");
  const replyTo = argValue("--reply-to")?.trim();
  const dryRun = hasFlag("--dry-run");
  const attachResume = hasFlag("--attach-resume");
  const attachPath = argValue("--attach");
  const mailboxRaw = argValue("--mailbox");
  const resolved = resolveMailbox(mailboxRaw);
  if (!resolved.ok) {
    console.error('mailbox must be "default" or "kiniks"');
    process.exit(2);
  }
  const mailbox = resolved.mailbox;

  if (!to || !subject) {
    console.error(
      "Usage: tsx scripts/send-corp-mail.ts --to ADDR --subject TEXT [--body-file PATH] [--reply-to ADDR] [--mailbox default|kiniks] [--attach-resume] [--attach PATH] [--dry-run]"
    );
    process.exit(2);
  }

  let text = "";
  if (bodyFile) {
    text = readFileSync(resolve(process.cwd(), bodyFile), "utf8");
  } else if (!process.stdin.isTTY) {
    text = await readStdin();
  }
  text = text.trim();
  if (!text) {
    console.error("Body empty: pass --body-file or pipe stdin");
    process.exit(2);
  }

  const attachments: CorpMailAttachment[] = [];
  try {
    if (attachPath) {
      attachments.push(await loadPdfAttachmentFromPath(resolve(process.cwd(), attachPath)));
    }
    if (attachResume) {
      const pdf = await downloadResumePdf();
      attachments.push({
        filename: RESUME_PDF_FILENAME,
        content: pdf,
        contentType: "application/pdf",
      });
    }
  } catch (err) {
    const code = err instanceof ResumePdfError ? err.code : "attachment_invalid";
    console.error(`[corp-mail] attachment refused: ${code}`);
    process.exit(2);
  }

  const from =
    mailbox === "kiniks" ? config.kiniksSmtpFrom : config.mailFrom;
  console.log("[corp-mail] status:", JSON.stringify(mailStatus()));
  console.log(`[corp-mail] mailbox=${mailbox} from=${from} to=${to}`);
  console.log(`[corp-mail] subject=${subject}`);
  for (const a of attachments) {
    console.log(
      `[corp-mail] attachment filename=${a.filename} bytes=${a.content.length} sha256=${sha256Hex(a.content)}`
    );
  }

  if (dryRun) {
    console.log("[corp-mail] dry-run — not sending.");
    process.exit(0);
  }

  const ready =
    mailbox === "kiniks" ? kiniksSmtpConfigured() : mailConfigured();
  if (!ready) {
    console.error(
      mailbox === "kiniks"
        ? "[corp-mail] kiniks SMTP not configured. Set KINIKS_SMTP_HOST, KINIKS_SMTP_PORT, KINIKS_SMTP_TLS_MODE, KINIKS_SMTP_USER, KINIKS_SMTP_PASSWORD, KINIKS_SMTP_FROM."
        : "[corp-mail] not configured. Set RESEND_API_KEY + MAIL_FROM (preferred) or SMTP_* fallback."
    );
    process.exit(1);
  }

  const result = await sendCorpMail({
    to,
    subject,
    text,
    replyTo,
    mailbox,
    ...(attachments.length ? { attachments } : {}),
  });
  console.log(
    `[corp-mail] ok provider=${result.provider} messageId=${result.messageId}`
  );
}

main().catch((err) => {
  console.error("[corp-mail] failed", err);
  process.exit(1);
});
