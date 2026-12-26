/**
 * Back-compat re-exports. Prefer importing from `./corpMail.js`.
 * Default mailbox From is SMTP_FROM via SMTP_*. Resend is used only when configured. No SMTP_FROM_NAME.
 */
export {
  sendCorpMail,
  smtpConfigured,
  smtpStatus,
  mailConfigured,
  mailStatus,
  resendConfigured,
  preferredMailProvider,
  type CorpMailPayload,
  type CorpMailAttachment,
  type MailProvider,
} from "./corpMail.js";
