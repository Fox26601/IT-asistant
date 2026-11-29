# Voice support (IT-asistant side)

Pairs with HornyFans docs under `docs/voice/` (RFC, gateway, CRM, payment handoff, supervisor/mail, ops).

## Layout

| Path | Role |
|------|------|
| `messaging/voice/gateway.ts` | Turn protocol + `POST /webhooks/voice-turn` handler |
| `sales-manager/agent/conversationCore.ts` | Channel-agnostic turn entry over `dialogue.ts` |
| `sales-manager/agent/voicePolicy.ts` | No card-by-voice + short spoken rules |
| `sales-manager/control/supervisorPlane.ts` | Approvals + kill switches |
| `mail/ownerMailGovernance.ts` | Policy over existing Resend/SMTP |
| `sales-manager/siteApi.ts` | Voice-safe HornyFans clients |
| `sales-manager/db/sessions.ts` | `channel: "voice"` supported |

## Webhook

`POST /webhooks/voice-turn`  
Header: `x-webhook-secret`  
Body: `{ event, transcript, provider, provider_call_id, from_e164, … }`

Health exposes `voice.turnWebhook` and `voice.suspended`.

## Default cost stack

Telnyx + Deepgram + existing Gemini dialogue. Gateway stays dumb; site is source of truth.
