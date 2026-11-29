/**
 * Voice-channel safety: adult-domain refusals + hard ban on card capture by voice.
 */

const CARD_PATTERNS: RegExp[] = [
  /\b(?:\d[ -]*?){13,19}\b/,
  /\bcvv\b/i,
  /\bcvc\b/i,
  /\bexpir(?:y|ation)\b/i,
  /\bcard\s*(?:number|num|#)\b/i,
];

const HARD_REFUSAL =
  "I cannot take card details over the phone. I will send a secure payment link instead, or connect you with a human.";

export type VoicePolicyDecision =
  | { ok: true }
  | { ok: false; reason: "card_data" | "empty"; say: string };

export function checkCallerTranscript(transcript: string): VoicePolicyDecision {
  const t = String(transcript || "").trim();
  if (!t) {
    return {
      ok: false,
      reason: "empty",
      say: "I did not catch that. Could you repeat briefly?",
    };
  }
  for (const re of CARD_PATTERNS) {
    if (re.test(t)) {
      return { ok: false, reason: "card_data", say: HARD_REFUSAL };
    }
  }
  return { ok: true };
}

export function assistantMustNotRequestCard(promptHint: string): boolean {
  return !/\b(card number|cvv|cvc|expiry)\b/i.test(promptHint);
}

export const VOICE_SYSTEM_ADDENDUM = `
VOICE CHANNEL RULES:
- Keep spoken answers short (1-3 sentences).
- Never ask for card number, CVV, or expiry. Use payment handoff link only.
- Confirm recording consent when required by locale.
- On unsafe/illegal/underage requests: refuse, do not engage, escalate.
- Prefer catalog/policy/availability tools; never invent prices.
`.trim();
