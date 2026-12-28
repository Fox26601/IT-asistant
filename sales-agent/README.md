# Sales dialogue agent (Telegram + web → Calendar)

Booking assistant for **symbolicpleasures.com**: qualifies clients in Telegram (text / photo / voice), accepts website leads, reads live catalog/availability/policy from the site API, writes a Google Calendar hold, and pings you in Telegram.

WhatsApp / Instagram are **not** included (Meta Business + adult-commerce policy limits).

## Layout (product domains)

See [`docs/STRUCTURE.md`](docs/STRUCTURE.md). Vercel root stays **`sales-agent`**; route paths are unchanged.

| Folder | Domain |
|--------|--------|
| `sales-manager/` | Dialogue, sessions, escalations, site API, calendar |
| `messaging/` | Telegram bot + owner / ops notifies |
| `mail/` | Corp outbound mail (no `SMTP_FROM_NAME`) |
| `api/` | Vercel entry — do not move |
| `config/` / `shared/` / `bot/` | Env, HTTP/security, Node entry |

## Setup (local)

```bash
cd sales-agent
cp .env.example .env
npm install
```

### 1) Telegram

1. [@BotFather](https://t.me/BotFather) → `/newbot` → `TELEGRAM_BOT_TOKEN`
2. `TELEGRAM_BOT_USERNAME` (without `@`)
3. Set `TELEGRAM_OWNER_USER_ID` to your Telegram user id, then message bot in **private** chat: `/owner` → bot replies with your user `chat_id`. Put that value in Vercel `OWNER_TELEGRAM_CHAT_ID` (must **not** be the bot’s own id — that causes 403 “bot can't send messages to the bot”). `/start` alone is for buyers.
4. Set `TELEGRAM_WEBHOOK_SECRET` to a long random string (webhook **path** + Telegram `secret_token` header)

### 2) Gemini

`GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey).  
Optional: `GEMINI_MODEL` (default `gemini-3.8-flash`).

### 3) Site API

Read-only tools call `SITE_BASE_URL/api/sales-agent/*` with header `x-webhook-secret: SITE_WEBHOOK_SECRET`.

| Key | Notes |
|---|---|
| `SITE_BASE_URL` | default `https://symbolicpleasures.com` (no trailing slash) |
| `SITE_WEBHOOK_SECRET` | same as site `SALES_AGENT_WEBHOOK_SECRET`; if empty, falls back to `WEBHOOK_SECRET` |

Agent starts without a site secret (mock/dev), but site tools return `site_not_configured` until set.

`fetch_catalog` and `fetch_policy` use an in-process **TTL cache (~5 min)**. Availability and status endpoints are always fresh. Policy `hard_limits` / `limits_text` are stripped before the model sees them.

If catalog/policy do not answer a question, the agent calls **`escalate_to_operator`** → site admin AI tab (`https://symbolicpleasures.com/admin?tab=ai`). Escalation follow-ups: on Node/Docker a background poller (~every 3 min); on **Vercel** a Cron job hits `GET /cron/escalations` every 3 minutes. **answered** → paraphrase follow-up to the buyer in Telegram; **dismissed** → short “not confirmed” + `/book` or `/contact`, then clear pending. Web sessions store the reply on the session and notify the owner.

If `/api/sales-agent/escalations` is still **404**, tools return `not_available` and the agent falls back to `/contact` or `/book` | `/customs` | `/browse` (no follow-up promise).

Smoke:

```bash
curl -sS "$SITE_BASE_URL/api/sales-agent/catalog" -H "x-webhook-secret: $SITE_WEBHOOK_SECRET"
curl -sS "$SITE_BASE_URL/api/sales-agent/policy" -H "x-webhook-secret: $SITE_WEBHOOK_SECRET"
# without header → 401
curl -sS -o /dev/null -w "%{http_code}\n" "$SITE_BASE_URL/api/sales-agent/catalog"
# escalations (200 when site Part B is live; 404 until then)
curl -sS -w "\n%{http_code}\n" -X POST "$SITE_BASE_URL/api/sales-agent/escalations" \
  -H "x-webhook-secret: $SITE_WEBHOOK_SECRET" -H "Content-Type: application/json" \
  -d '{"question":"smoke","topic":"smoke","session_id":"smoke"}'
```

### 4) Google Calendar (optional)

`ALLOW_MOCK_INTEGRATIONS=true` until OAuth is done. Then `npm run auth:google`.

### 5) Run locally

```bash
npm run start
```

- `PUBLIC_BASE_URL=http://localhost:3847` → **long polling** (Node only)
- HTTPS public URL / **Vercel** → **Telegram webhook** (long-poll cannot run on serverless)

## Deploy on Vercel (primary)

Repo: GitHub `Fox26601/IT-asistant` (**public**). Root directory: **`sales-agent`** ([`vercel.json`](vercel.json) + [`api/index.ts`](api/index.ts)). Secrets live only in Vercel env — never in git.

1. Vercel → **Add New Project** → import `Fox26601/IT-asistant`
2. **Root Directory:** `sales-agent` · Node **22.x** · Framework: Other
3. After first deploy, copy the URL, e.g. `https://it-asistant.vercel.app`
4. Project → **Settings → Environment Variables** (Production + Preview):

| Key | Notes |
|---|---|
| `TELEGRAM_BOT_TOKEN` | from BotFather |
| `OWNER_TELEGRAM_CHAT_ID` | your user chat id from `/owner` (not the bot id) |
| `TELEGRAM_OWNER_USER_ID` | Telegram user id allowed to run `/owner`; unset disables `/owner` |
| `TELEGRAM_BOT_USERNAME` | without `@` |
| `TELEGRAM_WEBHOOK_SECRET` | long random string |
| `GEMINI_API_KEY` | AI Studio |
| `GEMINI_MODEL` | e.g. `gemini-2.5-flash` |
| `WEBHOOK_SECRET` | admin routes (`corp-mail`, `voice-turn`, `setup-telegram`); use a value different from `SITE_WEBHOOK_SECRET` |
| `SITE_BASE_URL` | `https://symbolicpleasures.com` |
| `SITE_WEBHOOK_SECRET` | same as site `SALES_AGENT_WEBHOOK_SECRET`; also guards `ops-alert`, `site-lead`, `site-message` |
| `PUBLIC_BASE_URL` | `https://<project>.vercel.app` or custom host — **HTTPS**, **no trailing slash** |
| `ALLOW_MOCK_INTEGRATIONS` | `true` until Calendar OAuth |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` / `SMTP_TLS_MODE` | default mailbox. From is `SMTP_FROM` = `Danila.foxman@gmail.com` via `SMTP_*` |
| `KINIKS_SMTP_HOST` / `KINIKS_SMTP_PORT` / `KINIKS_SMTP_TLS_MODE` / `KINIKS_SMTP_USER` / `KINIKS_SMTP_PASSWORD` / `KINIKS_SMTP_FROM` | second mailbox only. From is `KINIKS_SMTP_FROM` = `kiniks@symbolicpleasures.com`. Select with `mailbox=kiniks` |
| `RESEND_API_KEY` | Resend only. Leave unset unless Resend is configured |
| `MAIL_FROM` | Resend From only. Unused while Resend is unset. When unset, the default sender is `SMTP_FROM` |
| `CRON_SECRET` | random; Cron sends `Authorization: Bearer …` |

Outgoing mail is signed by the team (brand sign-off), never with a personal name, unless the request explicitly names the signer. The rule lives in `SIGNOFF_POLICY` (`sales-manager/agent/prompts.ts`) and in [`AGENTS.md`](../AGENTS.md); `/webhooks/corp-mail` and `npm run mail:send` send the body as given.

Do **not** set `SMTP_FROM_NAME`.

5. Redeploy → `GET https://…/health` → `ok: true`; details (`runtime`, integrations) via `GET /health/details` with `x-webhook-secret`
6. Register Telegram webhook once:

```bash
curl -sS -X POST "$PUBLIC_BASE_URL/webhooks/setup-telegram" \
  -H "x-webhook-secret: $WEBHOOK_SECRET"
```

7. DM `@Symbolic_Bot` → `/owner` → put `chat_id` into `OWNER_TELEGRAM_CHAT_ID` if still wrong.

**Notes:** Sessions + escalations use Postgres schema `it_assistant` (`DATABASE_URL` / `POSTGRES_URL`). Runtime does not create tables. Escalations Cron: `*/3 * * * *` → `/cron/escalations`. After a database cutover, `GET /cron/rebuild-followups` with `Authorization: Bearer CRON_SECRET` rebuilds follow-ups from the site. `maxDuration` = 60s.

### Wire the website (HornyFans)

| Key | Value |
|---|---|
| `SALES_AGENT_URL` | same as agent `PUBLIC_BASE_URL` (Vercel HTTPS) |
| `SALES_AGENT_WEBHOOK_SECRET` | same as agent `WEBHOOK_SECRET` |

Redeploy the site. Form proxy: `POST {SALES_AGENT_URL}/webhooks/site-lead` + `x-webhook-secret`.

### Legacy: Render (optional)

[`Dockerfile`](Dockerfile) / [`render.yaml`](render.yaml) still work for a long-running Node process (long-poll or webhook). Prefer Vercel.

## Owner mail and support replies

Owner-only commands (private chat, allowlisted owner):

- `/mail <payment|booking|customs|physical> <order_id> [kiniks|gmail] [text]` drafts a letter to the order's customer; without text a template picker is shown.
- `/mail to <address> [kiniks|gmail] <text>` drafts a letter to a third-party address (separate confirmation button).
- `/support` shows the support inbox summary with a reply-draft button per waiting chat; `/reply <ref> <text>` drafts a manual reply.

Every send is a two-step confirmation on the site (`mail.send`, `support.reply_chat`). The default mailbox is the personal Gmail: From is `SMTP_FROM` (`Danila.foxman@gmail.com`) via `SMTP_*`, and it needs its own confirmation button. The kiniks mailbox (`KINIKS_SMTP_FROM` = `kiniks@symbolicpleasures.com`) is used only when picked or typed. `MAIL_FROM` is the Resend From and is unused while Resend is unset. Sending is refused unless `OWNER_MAIL_ENABLED=true`; drafts and the summary keep working. Mail goes out through a policy layer (one recipient, no CR/LF, denylist, no attachments, Postgres quota of `OWNER_MAIL_HOURLY_LIMIT` per hour and `OWNER_MAIL_DAILY_LIMIT` per day). Draft tables `it_assistant.owner_mail_drafts` and `it_assistant.owner_reply_drafts` must already exist; runtime does not create them.

### Owner dialogue (read-only)

With `OWNER_DIALOGUE_ENABLED=true`, free text from an allowlisted owner in a private chat goes to a separate Gemini contour. It can only call parameterized read tools backed by `/api/owner/*` (orders, digest, stuck items, intake status, audit log, support summary, dispute) and `create_reply_draft` / `create_mail_draft`, which reuse the existing draft flows. There is no SQL, no write or send tool, and no confirmation tool: the owner presses the buttons. Tool data is rendered by server formatters and shown verbatim; the model only sees it wrapped in `<untrusted_customer_data>` (truncated, PII-masked, forged tags neutralised) and adds a short comment that is stripped of secrets, links, contacts and non-whitelisted commands. Limits: 3 model rounds, 6 tool calls, `OWNER_DIALOGUE_HOURLY_LIMIT` requests per hour per owner. Groups, other accounts and `/client` test mode never reach it.

## Ops alerts (site → Telegram owner)

The website posts structured ops alerts here; the agent forwards them to `OWNER_TELEGRAM_CHAT_ID` (same bot as booking leads). Auth: header `x-webhook-secret` = `WEBHOOK_SECRET` (query `?secret=` is rejected).

```bash
curl -X POST "$PUBLIC_BASE_URL/webhooks/ops-alert" \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: YOUR_WEBHOOK_SECRET" \
  -d '{
    "severity": "P1",
    "code": "userpath.pay.fulfill_fail",
    "fingerprint": "fulfill_fail:nowpayments",
    "count": 1,
    "text": "Оплата: fulfill не прошёл (nowpayments).",
    "meta": { "request_id": "abc", "path": "/webhooks/nowpayments" }
  }'
```

Response: `{ ok, deduped, fingerprint }`. Same fingerprint is silenced for ~15 minutes in-process. Site env: `SALES_AGENT_URL` + `SALES_AGENT_WEBHOOK_SECRET` (no Slack required).

## Website form (curl)

```bash
curl -X POST "$PUBLIC_BASE_URL/webhooks/site-lead" \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: YOUR_WEBHOOK_SECRET" \
  -d '{
    "name":"Alex",
    "contact":"@alex",
    "message":"Looking for Saturday evening",
    "topic":"booking",
    "source":"site",
    "page":"/book",
    "buyer_gender":"man"
  }'
```

Response: `ok`, `sessionId`, `reply`, `continueInTelegram`, `suggestedPages` (`book` \| `customs` \| `browse`).

Optional booking status seed:

```json
{
  "booking": {
    "order_id": "ord_…",
    "meeting_type": "webcam",
    "service": "session",
    "slot": "2026-11-10T18:00:00+02:00",
    "price_usd": 120
  }
}
```

## Dialogue → deal

Gemini tools: `update_slots`, `create_deal` (calendar hold + owner notify — **not** payment), `handoff_human`, site read tools (`fetch_catalog`, `fetch_availability`, `fetch_policy`, `fetch_booking_status`, `fetch_customs_status`, `fetch_compatible_practices`), plus `escalate_to_operator` / `check_escalations`.

Checkout CTAs stay on the site: `/book`, `/customs`, `/browse` (plus `/contact` when escalations API is unavailable).

Collects: need, format, budget/package, preferred date-time, contact, consent → Calendar + owner Telegram.

Client commands: `/start`, `/status`.

## Corp outbound email (optional)

Ops / PayPal Support mail goes **from this service**, not from HornyFans app code.

Default mailbox: omit `mailbox`, or pass `mailbox=default`. From is `SMTP_FROM` via `SMTP_*`. That From is `Danila.foxman@gmail.com`.

Second mailbox: choose `mailbox=kiniks` explicitly (`POST /webhooks/corp-mail` with `"mailbox":"kiniks"`, or `npm run mail:send -- --mailbox kiniks`). From is `KINIKS_SMTP_FROM` (`kiniks@symbolicpleasures.com`) via `KINIKS_SMTP_*`.

`MAIL_FROM` is the Resend From only. Leave `MAIL_FROM` and `RESEND_API_KEY` unset unless Resend is actually configured. When `MAIL_FROM` is unset, the default sender is `SMTP_FROM`. If both `RESEND_API_KEY` and a From address are set, the default mailbox sends through Resend; `mailbox=kiniks` still uses `KINIKS_SMTP_*`.

| Key | Notes |
|---|---|
| `SMTP_HOST` / `PORT` / `USER` / `PASSWORD` / `FROM` | default mailbox |
| `SMTP_TLS_MODE` | `auto` \| `starttls` \| `ssl` \| `plain` |
| `KINIKS_SMTP_*` | second mailbox; required only when sending as kiniks |
| `RESEND_API_KEY` | unused while Resend is unset |
| `MAIL_FROM` | Resend From only; falls back to `SMTP_FROM` when Resend is configured — **no** display-name |

Do **not** set `SMTP_FROM_NAME`. If Resend is used, verify the sending domain (or Resend onboarding domain) in the Resend dashboard before production mail.

Corp-mail can attach a PDF. Job applications use `--attach-resume` or `"attachResume": true`, which downloads `Daniil_Gorlov_CV.pdf` and refuses the send if the file is missing, not a PDF, or not the canonical resume. Owner-confirmed mail still forbids attachments.

```bash
npm run mail:send -- --to you@example.com \
  --subject "IT-asistant mail smoke" \
  --body-file ./body.txt

npm run mail:send -- --to you@example.com \
  --subject "Job application" \
  --body-file ./body.txt \
  --attach-resume

curl -X POST "$PUBLIC_BASE_URL/webhooks/corp-mail" \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: $WEBHOOK_SECRET" \
  -d '{"to":"…","subject":"…","text":"…","confirm":"SEND"}'

curl -X POST "$PUBLIC_BASE_URL/webhooks/corp-mail" \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: $WEBHOOK_SECRET" \
  -d '{"to":"…","subject":"…","text":"…","confirm":"SEND","attachResume":true}'
```

`GET /health/details` (with `x-webhook-secret`) → `mail.configured` / `mail.provider` (`resend` \| `smtp`).
