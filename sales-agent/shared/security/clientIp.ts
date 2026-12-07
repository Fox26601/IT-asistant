/**
 * Best-effort client IP extraction for attribution on AI escalations.
 * Telegram Bot API does not expose end-user IP; leave empty for that channel.
 */

const IPV4_RE =
  /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^[0-9a-f:]+$/i;

export function normalizeClientIp(raw: string | undefined | null): string {
  let ip = String(raw || "").trim();
  if (!ip || ip === "unknown") return "";
  // strip quotes / brackets
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  // drop zone id / port for IPv4 host:port
  if (ip.includes(".") && ip.includes(":") && !ip.includes("::")) {
    ip = ip.split(":")[0] || ip;
  }
  if (IPV4_RE.test(ip) || IPV6_RE.test(ip)) return ip;
  return "";
}

/** First public-ish hop from X-Forwarded-For / X-Real-IP / CF-Connecting-IP. */
export function clientIpFromHeaders(
  header: (name: string) => string | undefined
): string {
  const cf = normalizeClientIp(header("cf-connecting-ip"));
  if (cf) return cf;
  const real = normalizeClientIp(header("x-real-ip"));
  if (real) return real;
  const xff = String(header("x-forwarded-for") || "");
  for (const part of xff.split(",")) {
    const ip = normalizeClientIp(part);
    if (ip) return ip;
  }
  const client = normalizeClientIp(header("x-client-ip"));
  return client;
}

export type EscalationAttribution = {
  client_ip?: string;
  telegram_user_id?: string;
  user_agent?: string;
  channel?: "telegram" | "web" | "voice" | string;
};
