# Agent instructions

## Outgoing email and messages

- Default mailbox: omit `mailbox`, or pass `mailbox=default`. From is `SMTP_FROM` via `SMTP_*`. That From is `Danila.foxman@gmail.com`.
- Second mailbox: choose `mailbox=kiniks` explicitly. From is `KINIKS_SMTP_FROM` (`kiniks@symbolicpleasures.com`) via `KINIKS_SMTP_*`. Do not use the kiniks address as the default From, and do not put it in `SMTP_FROM` or `MAIL_FROM`.
- `MAIL_FROM` is the Resend From only. Leave `MAIL_FROM` and `RESEND_API_KEY` unset unless Resend is actually configured. When `MAIL_FROM` is unset, the default sender is `SMTP_FROM`.
- Sign outgoing email and drafted messages with the team sign-off ("Symbolic Pleasures team") only.
- Never sign with, or introduce the sender by, a personal name of the owner or any staff member, unless the task or request explicitly names the signer.
- Put the sign-off in the template or prompt that composes the text (`SIGNOFF_POLICY` in `sales-agent/sales-manager/agent/prompts.ts`); do not post-process arbitrary text to strip or inject names.
- The mail transport (`sales-agent/mail/`) sends the body it is given and does not alter it.
