import type { InlineKeyboard } from "grammy";
import {
  buildActionInlineKeyboard,
  extractActionButtons,
  formatOwnerEvent,
  parseOwnerEvent,
} from "./eventFormat.js";
import {
  OWNER_EVENT_MAX_BYTES,
  verifyOwnerEventSignature,
} from "../shared/security/ownerSignature.js";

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
  const replyMarkup = buildActionInlineKeyboard(actions);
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
  return { status: 200, body: { ok: true, deduped: false } };
}
