import { verifyRenderWebhook } from "../shared/security/ownerSignature.js";
import { formatRenderDeploy, type RenderDeployStatus } from "./digestFormat.js";
import type { EventStore, OwnerEventResult } from "./ownerEventHandler.js";

export function mapRenderEvent(payload: unknown): {
  status: RenderDeployStatus;
  serviceId: string;
  deployId: string;
} | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { type?: unknown; data?: Record<string, unknown> };
  const type = typeof p.type === "string" ? p.type : "";
  const data = p.data && typeof p.data === "object" ? p.data : {};
  const serviceId = typeof data.serviceId === "string" ? data.serviceId : "";
  const deployId = typeof data.id === "string" ? data.id : "";
  if (type === "deploy_started") return { status: "started", serviceId, deployId };
  if (type !== "deploy_ended") return null;
  const status = typeof data.status === "string" ? data.status.toLowerCase() : "";
  if (status === "succeeded" || status === "live") return { status: "live", serviceId, deployId };
  if (status === "failed") return { status: "failed", serviceId, deployId };
  if (status === "canceled" || status === "cancelled") {
    return { status: "canceled", serviceId, deployId };
  }
  return null;
}

export async function handleRenderDeploy(
  input: {
    rawBody: string;
    webhookId: string | undefined;
    timestampHeader: string | undefined;
    signatureHeader: string | undefined;
  },
  deps: {
    secret: string;
    store: EventStore;
    send: (text: string) => Promise<"sent" | "failed">;
    nowMs?: number;
  }
): Promise<OwnerEventResult> {
  if (Buffer.byteLength(input.rawBody) > 64 * 1024) {
    return { status: 413, body: { error: "payload_too_large" } };
  }
  const check = verifyRenderWebhook({
    secret: deps.secret,
    id: input.webhookId,
    timestampHeader: input.timestampHeader,
    signatureHeader: input.signatureHeader,
    body: input.rawBody,
    nowMs: deps.nowMs,
  });
  if (!check.ok) {
    return check.reason === "not_configured"
      ? { status: 503, body: { error: "not_configured" } }
      : { status: 401, body: { error: "unauthorized" } };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(input.rawBody);
  } catch {
    return { status: 400, body: { error: "invalid_json" } };
  }
  const mapped = mapRenderEvent(payload);
  if (!mapped) return { status: 200, body: { ok: true, ignored: true } };

  const eventId = `render:${(input.webhookId || "").trim()}`;
  let fresh: boolean;
  try {
    fresh = await deps.store.claim(eventId, "render");
  } catch {
    return { status: 503, body: { error: "store_unavailable" } };
  }
  if (!fresh) return { status: 200, body: { ok: true, deduped: true } };
  const sent = await deps.send(formatRenderDeploy(mapped.status, mapped.serviceId, mapped.deployId));
  if (sent !== "sent") {
    await deps.store.release(eventId).catch(() => undefined);
    return { status: 502, body: { ok: false, error: "telegram_send_failed" } };
  }
  return { status: 200, body: { ok: true, deduped: false } };
}
