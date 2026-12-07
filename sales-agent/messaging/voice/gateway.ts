/**
 * Voice media gateway: turn protocol + webhook skeleton.
 * Telephony/STT/TTS vendors are abstracted; business brain stays ConversationCore.
 */
import type { Context } from "hono";
import { resolveSitePath } from "../../sales-manager/siteLinks.js";
import { redactSecrets } from "../../shared/security/redact.js";
import {
  handleConversationTurn,
  voiceShortenReply,
} from "../../sales-manager/agent/conversationCore.js";
import { checkCallerTranscript } from "../../sales-manager/agent/voicePolicy.js";
import {
  createSession,
  getSessionById,
  saveSession,
} from "../../sales-manager/db/sessions.js";
import {
  createCall,
  createPaymentHandoff,
  createTicket,
  lookupCaller,
  postCallOutcome,
  enqueueOperator,
} from "../../sales-manager/siteApi.js";

export type VoiceTurnEvent =
  | "user_turn"
  | "greet"
  | "hangup"
  | "transfer_request";

export type VoiceTurnRequest = {
  call_id?: string;
  session_id?: string | null;
  provider?: string;
  provider_call_id?: string;
  from_e164?: string;
  to_e164?: string;
  locale?: string;
  transcript?: string;
  asr_confidence?: number;
  event?: VoiceTurnEvent;
  consent_recording?: boolean;
};

export type VoiceTurnAction =
  | { type: "create_ticket"; ticket_id: string }
  | { type: "payment_handoff"; handoff_id: string }
  | { type: "transfer_human"; queue_item_id: string }
  | { type: "end_call"; disposition: string };

export type VoiceTurnResponse = {
  session_id: string;
  call_id?: string;
  say: string;
  language: string;
  actions: VoiceTurnAction[];
  barge_in: boolean;
};

export async function handleVoiceTurn(
  body: VoiceTurnRequest
): Promise<VoiceTurnResponse> {
  const language = (body.locale || "en").slice(0, 16) || "en";
  const actions: VoiceTurnAction[] = [];

  let callId = String(body.call_id || "").trim();
  if (!callId && body.provider_call_id) {
    const created = await createCall({
      provider: body.provider || "telnyx",
      provider_call_id: body.provider_call_id,
      from_e164: body.from_e164,
      to_e164: body.to_e164,
      locale: language,
      consent_recording: body.consent_recording,
      state: body.event === "greet" ? "greet" : "active",
    });
    if (created.ok && created.data && typeof created.data === "object") {
      const call = (created.data as { call?: { id?: string } }).call;
      if (call?.id) callId = call.id;
    }
  }

  if (body.from_e164) {
    await lookupCaller(body.from_e164);
  }

  let session =
    (body.session_id && (await getSessionById(String(body.session_id)))) ||
    null;
  if (!session) {
    const external =
      String(body.provider_call_id || body.call_id || body.from_e164 || "").trim() ||
      crypto.randomUUID();
    session = await createSession("voice", external);
  }

  if (body.event === "greet") {
    const say =
      language.startsWith("ru")
        ? "Здравствуйте. Это поддержка. Чем помочь? Для качества разговор может записываться — скажите, если не согласны."
        : "Hello, you reached support. How can I help? This call may be recorded for quality — say if you do not consent.";
    await saveSession(session);
    return {
      session_id: session.id,
      call_id: callId || undefined,
      say,
      language,
      actions,
      barge_in: true,
    };
  }

  if (body.event === "hangup") {
    if (callId) {
      await postCallOutcome(callId, {
        state: "ended",
        disposition: "abandoned",
        session_id: session.id,
      });
    }
    return {
      session_id: session.id,
      call_id: callId || undefined,
      say: "",
      language,
      actions: [{ type: "end_call", disposition: "abandoned" }],
      barge_in: false,
    };
  }

  if (body.event === "transfer_request") {
    const q = await enqueueOperator({
      call_id: callId || undefined,
      reason: "caller_requested_human",
    });
    let queueId = "";
    if (q.ok && q.data && typeof q.data === "object") {
      queueId = String((q.data as { item?: { id?: string } }).item?.id || "");
    }
    if (queueId) {
      actions.push({ type: "transfer_human", queue_item_id: queueId });
    }
    return {
      session_id: session.id,
      call_id: callId || undefined,
      say:
        language.startsWith("ru")
          ? "Перевожу на оператора. Оставайтесь на линии."
          : "Connecting you to a human. Please stay on the line.",
      language,
      actions,
      barge_in: false,
    };
  }

  const policy = checkCallerTranscript(String(body.transcript || ""));
  if (!policy.ok) {
    if (policy.reason === "card_data") {
      const hand = await createPaymentHandoff({
        call_id: callId || undefined,
        intent: "booking",
        delivery: "sms",
        checkout_path: await resolveSitePath("book"),
      });
      if (hand.ok && hand.data && typeof hand.data === "object") {
        const hid = String(
          (hand.data as { handoff?: { id?: string } }).handoff?.id || ""
        );
        if (hid) actions.push({ type: "payment_handoff", handoff_id: hid });
      }
      const ticket = await createTicket({
        kind: "billing",
        phone_e164: body.from_e164,
        call_id: callId || undefined,
        subject: "payment_handoff_after_card_refusal",
      });
      if (ticket.ok && ticket.data && typeof ticket.data === "object") {
        const tid = String(
          (ticket.data as { ticket?: { id?: string } }).ticket?.id || ""
        );
        if (tid) actions.push({ type: "create_ticket", ticket_id: tid });
      }
    }
    return {
      session_id: session.id,
      call_id: callId || undefined,
      say: policy.say,
      language,
      actions,
      barge_in: true,
    };
  }

  const turn = await handleConversationTurn({
    session,
    userText: String(body.transcript || ""),
    channel: "voice",
    attribution: {
      channel: "voice",
      // Voice carriers rarely give public IP; phone E.164 is in session.externalUserId.
    },
    voice: {
      callId,
      asrConfidence: body.asr_confidence,
      locale: language,
      consentRecording: body.consent_recording,
    },
  });
  await saveSession(turn.session);

  return {
    session_id: turn.session.id,
    call_id: callId || undefined,
    say: voiceShortenReply(turn.replyText),
    language,
    actions,
    barge_in: true,
  };
}

/** Hono adapter for POST /webhooks/voice-turn */
export async function voiceTurnWebhook(c: Context) {
  let body: VoiceTurnRequest;
  try {
    body = (await c.req.json()) as VoiceTurnRequest;
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  try {
    const result = await handleVoiceTurn(body);
    return c.json({ ok: true, ...result });
  } catch (err) {
    console.error("[voice-turn] failed", redactSecrets(err));
    return c.json({ error: "voice_turn_failed" }, 500);
  }
}
