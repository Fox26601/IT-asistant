# Agent instructions

## Outgoing email and messages

- Sign outgoing email and drafted messages with the team sign-off ("Symbolic Pleasures team") only.
- Never sign with, or introduce the sender by, a personal name of the owner or any staff member, unless the task or request explicitly names the signer.
- Put the sign-off in the template or prompt that composes the text (`SIGNOFF_POLICY` in `sales-agent/sales-manager/agent/prompts.ts`); do not post-process arbitrary text to strip or inject names.
- The mail transport (`sales-agent/mail/`) sends the body it is given and does not alter it.
