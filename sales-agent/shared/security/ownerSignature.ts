import { createHmac, timingSafeEqual } from "node:crypto";

export const OWNER_SIGNATURE_TOLERANCE_SEC = 300;
export const OWNER_EVENT_MAX_BYTES = 64 * 1024;

export type SignatureCheck =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "missing" | "stale" | "mismatch" };

function hexEqual(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

export function signOwnerEvent(secret: string, timestamp: number, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** HMAC-SHA256 over "<unix>.<raw body>"; the previous secret is accepted during rotation. */
export function verifyOwnerEventSignature(input: {
  secrets: string[];
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  body: string;
  nowMs?: number;
}): SignatureCheck {
  const secrets = input.secrets.map((s) => s.trim()).filter((s) => s && s !== "change-me");
  if (secrets.length === 0) return { ok: false, reason: "not_configured" };
  const tsRaw = (input.timestampHeader || "").trim();
  const sig = (input.signatureHeader || "").trim().replace(/^sha256=/i, "");
  if (!/^[0-9]{1,12}$/.test(tsRaw) || !sig) return { ok: false, reason: "missing" };
  const ts = Number(tsRaw);
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - ts) > OWNER_SIGNATURE_TOLERANCE_SEC) {
    return { ok: false, reason: "stale" };
  }
  let match = false;
  for (const secret of secrets) {
    if (hexEqual(sig, signOwnerEvent(secret, ts, input.body))) match = true;
  }
  return match ? { ok: true } : { ok: false, reason: "mismatch" };
}

/**
 * Render webhooks are signed with Svix: base64(HMAC-SHA256("<id>.<timestamp>.<body>")),
 * header may carry several space-separated "v1,<sig>" entries.
 */
export function verifyRenderWebhook(input: {
  secret: string;
  id: string | undefined;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  body: string;
  nowMs?: number;
}): SignatureCheck {
  const secret = input.secret.trim();
  if (!secret || secret === "change-me") return { ok: false, reason: "not_configured" };
  const id = (input.id || "").trim();
  const tsRaw = (input.timestampHeader || "").trim();
  const header = (input.signatureHeader || "").trim();
  if (!id || !/^[0-9]{1,12}$/.test(tsRaw) || !header) return { ok: false, reason: "missing" };
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - Number(tsRaw)) > OWNER_SIGNATURE_TOLERANCE_SEC) {
    return { ok: false, reason: "stale" };
  }
  const keyText = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = Buffer.from(keyText, "base64");
  const expected = createHmac("sha256", key.length ? key : Buffer.from(secret))
    .update(`${id}.${tsRaw}.${input.body}`)
    .digest();
  let match = false;
  for (const part of header.split(/\s+/)) {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) continue;
    const got = Buffer.from(value, "base64");
    if (got.length === expected.length && timingSafeEqual(got, expected)) match = true;
  }
  return match ? { ok: true } : { ok: false, reason: "mismatch" };
}
