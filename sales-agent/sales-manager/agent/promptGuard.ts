/**
 * Sales-agent wrapper around shared fail-closed exfil guard.
 */
export {
  guardAssistantReply,
  injectionSafeReply,
  looksLikePromptInjection,
  looksLikeSecretLeak,
  PROMPT_INJECTION_TOPIC,
} from "../../shared/security/aiExfilGuard.js";
