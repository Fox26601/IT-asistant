import type { InlineKeyboard } from "grammy";
import {
  buildActionInlineKeyboard,
  extractActionButtons,
  formatOwnerEvent,
  parseOwnerEvent,
  type OwnerEvent,
} from "./eventFormat.js";
import {
  OWNER_EVENT_MAX_BYTES,
  verifyOwnerEventSignature,
} from "../shared/security/ownerSignature.js";
import { buildEscalationNotifyKeyboard } from "./escalationCards.js";
import { bindCb, type AiCbStore } from "./aiOpaqueTokens.js";
import { config } from "../config/env.js";

export type EventStore = {
  /** True when this id was newly recorded; false when it was already seen. */
  claim(eventId: string, source: string): Promise<boolean>;
  release(eventId: string): Promise<void>;
};

export type OwnerEventDeps = {
  secrets: string[];
  store: EventStore;
  send: (
    text: string,
    opts?: { replyMarkup?: InlineKeyboard }
  ) => Promise<"sent" | "failed">;
  attachActions?: boolean;
  nowMs?: number;
  /** When set, AI escalation push events get Approve/Dismiss/Handoff oe: buttons. */
  aiCbStore?: AiCbStore;
  ownerTelegramId?: string;
  publicBaseUrl?: string;
  /** Same buyer delivery as the escalation poller. Poller remains the backup. */
  deliverBuyerFollowUp?: (event: OwnerEvent) => Promise<void>;
};

export type OwnerEventResult = {
  status: number;
  body: Record<string, unknown>;
};

/** Verifies, dedupes and delivers one signed site event. Never throws. */
export async function handleOwnerEvent(
  input: {
    rawBody: string;
    timestampHeader: string | undefined;
    signatureHeader: string | undefined;
  },
  deps: OwnerEventDeps
): Promise<OwnerEventResult> {
  if (Buffer.byteLength(input.rawBody) > OWNER_EVENT_MAX_BYTES) {
    return { status: 413, body: { error: "payload_too_large" } };
  }
  const check = verifyOwnerEventSignature({
    secrets: deps.secrets,
    timestampHeader: input.timestampHeader,
    signatureHeader: input.signatureHeader,
    body: input.rawBody,
    nowMs: deps.nowMs,
  });
  if (!check.ok) {
    if (check.reason === "not_configured") {
      return { status: 503, body: { error: "not_configured" } };
    }
    return { status: 401, body: { error: "unauthorized" } };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return { status: 400, body: { error: "invalid_json" } };
  }
  const event = parseOwnerEvent(parsed);
  if (!event) return { status: 400, body: { error: "invalid_event" } };

  let fresh: boolean;
  try {
    fresh = await deps.store.claim(event.event_id, "site");
  } catch {
    return { status: 503, body: { error: "store_unavailable" } };
  }
  if (!fresh) {
    return { status: 200, body: { ok: true, deduped: true } };
  }
  const actions =
    deps.attachActions !== false
      ? extractActionButtons(event.data.actions)
      : [];
  let replyMarkup = buildActionInlineKeyboard(actions);
  // Enrich AI escalation opens/hot with IT oe: controls when HF did not attach oa: tokens.
  if (
    !replyMarkup &&
    deps.attachActions !== false &&
    deps.aiCbStore &&
    deps.ownerTelegramId &&
    (event.type === "ai.escalation.opened" || event.type === "ai.escalation.hot")
  ) {
    const escId = String(event.data.escalation_id || event.data.id || "").trim();
    if (/^[0-9a-f-]{36}$/i.test(escId)) {
      try {
        const ownerId = deps.ownerTelegramId;
        const bind = async (payload: Record<string, unknown>) => {
          const { data } = await bindCb(deps.aiCbStore!, { kind: "esc", ownerId, payload });
          return data;
        };
        replyMarkup = await buildEscalationNotifyKeyboard(bind, escId, {
          publicBaseUrl: deps.publicBaseUrl ?? config.publicBaseUrl,
        });
      } catch {
        /* fail open: still deliver text without keyboard */
      }
    }
  }
  const sent = await deps.send(
    formatOwnerEvent(event),
    replyMarkup ? { replyMarkup } : undefined
  );
  if (sent !== "sent") {
    try {
      await deps.store.release(event.event_id);
    } catch {
      /* the next retry sees a stale claim; the dispatcher dead-letters after its attempts */
    }
    return { status: 502, body: { ok: false, error: "telegram_send_failed" } };
  }
  if (
    deps.deliverBuyerFollowUp &&
    (event.type === "ai.escalation.answered" ||
      event.type === "ai.escalation.dismissed")
  ) {
    try {
      await deps.deliverBuyerFollowUp(event);
    } catch (err) {
      console.error(
        "[owner-event] buyer follow-up failed",
        err instanceof Error ? err.message : "error"
      );
    }
  }
  return { status: 200, body: { ok: true, deduped: false } };
}
