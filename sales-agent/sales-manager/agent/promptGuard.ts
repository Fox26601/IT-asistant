/**
 * Sales-agent wrapper around shared fail-closed exfil / PII guard.
 */
export {
  guardAssistantReply,
  injectionSafeReply,
  looksLikeCriticalPii,
  looksLikePiiProbe,
  looksLikePromptInjection,
  looksLikeSecretLeak,
  piiSafeReply,
  scrubBuyerFacingText,
  PII_PROBE_TOPIC,
  PROMPT_INJECTION_TOPIC,
} from "../../shared/security/aiExfilGuard.js";
