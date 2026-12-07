/**
 * Channel-agnostic conversation entry for sales-manager.
 * Telegram/web/voice adapters call handleConversationTurn with normalized text.
 * Business tools stay in dialogue.ts; this module is the stable turn contract.
 */
import { handleUserTurn } from "./dialogue.js";
import type { Session } from "../db/sessions.js";
import type { EscalationAttribution } from "../../shared/security/clientIp.js";

export type ConversationChannel = "telegram" | "web" | "voice";

export type ConversationTurnInput = {
  session: Session;
  userText: string;
  channel: ConversationChannel;
  /** Buyer attribution forwarded into HF AI escalations (IP / telegram id). */
  attribution?: EscalationAttribution;
  /** Voice-only metadata; ignored by non-voice channels. */
  voice?: {
    callId?: string;
    asrConfidence?: number;
    locale?: string;
    consentRecording?: boolean;
  };
};

export type ConversationTurnResult = {
  replyText: string;
  session: Session;
  channel: ConversationChannel;
};

/**
 * Run one user turn through the existing sales-manager brain.
 * Voice adapters should keep replies short at the channel layer.
 */
export async function handleConversationTurn(
  input: ConversationTurnInput
): Promise<ConversationTurnResult> {
  const text = String(input.userText || "").trim();
  const result = await handleUserTurn(input.session, text, {
    ...input.attribution,
    channel: input.attribution?.channel || input.channel,
  });
  return {
    replyText: result.reply,
    session: result.session,
    channel: input.channel,
  };
}

/** Soft length cap for spoken answers (gateway may still TTS the full string). */
export function voiceShortenReply(text: string, maxChars = 480): string {
  const t = String(text || "").trim().replace(/\s+/g, " ");
  if (t.length <= maxChars) return t;
  return `${t.slice(0, Math.max(0, maxChars - 1)).trim()}…`;
}
