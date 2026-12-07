import { createHmac, timingSafeEqual } from "node:crypto";

export const MINIAPP_INIT_DATA_MAX_AGE_SEC = 86_400; // 24h
const MAX_FUTURE_SKEW_SEC = 60;

export type VerifiedInitData = {
  ok: true;
  ownerId: string;
  authDate: number;
  user: {
    id: number;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
};

export type RejectedInitData = {
  ok: false;
  status: 401 | 403 | 503;
  error:
    | "not_configured"
    | "missing_init_data"
    | "invalid_init_data"
    | "expired_init_data"
    | "forbidden";
};

export type InitDataResult = VerifiedInitData | RejectedInitData;

/**
 * Validates Telegram Mini App `window.Telegram.WebApp.initData` per
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 * Fails closed if botToken or ownerAllowlist is missing, signature mismatches,
 * auth_date is stale/future, or user.id is not an allowlisted human owner.
 */
export function verifyTelegramInitData(
  initDataRaw: string | undefined,
  opts: {
    botToken: string;
    ownerAllowlist: readonly string[];
    nowSec?: number;
    maxAgeSec?: number;
  }
): InitDataResult {
  const token = opts.botToken.trim();
  if (!token || opts.ownerAllowlist.length === 0) {
    return { ok: false, status: 503, error: "not_configured" };
  }

  const raw = (initDataRaw ?? "").trim();
  if (!raw || raw.length > 8192) {
    return { ok: false, status: 401, error: raw ? "invalid_init_data" : "missing_init_data" };
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }

  const hashHex = (params.get("hash") ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hashHex)) {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }

  const pairs: string[] = [];
  for (const [k, v] of params.entries()) {
    if (k === "hash") continue;
    pairs.push(`${k}=${v}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(token, "utf8").digest();
  const expected = createHmac("sha256", secretKey).update(dataCheckString, "utf8").digest();
  const got = Buffer.from(hashHex, "hex");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }

  const authDateRaw = (params.get("auth_date") ?? "").trim();
  if (!/^[1-9][0-9]{0,12}$/.test(authDateRaw)) {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }
  const authDate = Number(authDateRaw);
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const maxAge = opts.maxAgeSec ?? MINIAPP_INIT_DATA_MAX_AGE_SEC;
  if (authDate > nowSec + MAX_FUTURE_SKEW_SEC || nowSec - authDate > maxAge) {
    return { ok: false, status: 401, error: "expired_init_data" };
  }

  const userRaw = params.get("user");
  if (!userRaw) {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }
  let parsedUser: unknown;
  try {
    parsedUser = JSON.parse(userRaw);
  } catch {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }
  if (!parsedUser || typeof parsedUser !== "object" || Array.isArray(parsedUser)) {
    return { ok: false, status: 401, error: "invalid_init_data" };
  }
  const u = parsedUser as Record<string, unknown>;
  if (u.is_bot === true) {
    return { ok: false, status: 403, error: "forbidden" };
  }
  const uid = typeof u.id === "number" && Number.isSafeInteger(u.id) && u.id > 0 ? String(u.id) : "";
  if (!uid || !opts.ownerAllowlist.includes(uid)) {
    return { ok: false, status: 403, error: "forbidden" };
  }

  return {
    ok: true,
    ownerId: uid,
    authDate,
    user: {
      id: Number(uid),
      first_name: typeof u.first_name === "string" ? u.first_name : undefined,
      last_name: typeof u.last_name === "string" ? u.last_name : undefined,
      username: typeof u.username === "string" ? u.username : undefined,
    },
  };
}

export type MiniAppDeepLinkOpts = {
  tab?: string;
  /** Opens Creator Hub for this creator profile id. */
  creator?: string;
  /** Hub section chip: overview|profile|media|booking|customs|live|wallet|earnings */
  section?: string;
  /** Queue panel: ops (default) | ai */
  queue?: string;
};

/** Returns HTTPS origin if suitable for Telegram WebApp buttons/menu, else null. */
export function resolveMiniAppUrl(
  publicBaseUrl: string,
  tabOrOpts?: string | MiniAppDeepLinkOpts
): string | null {
  const base = publicBaseUrl.trim().replace(/\/+$/, "");
  if (!/^https:\/\//i.test(base)) return null;
  if (/^https:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(base)) return null;
  const url = new URL(`${base}/owner-app`);
  const opts: MiniAppDeepLinkOpts =
    typeof tabOrOpts === "string" ? { tab: tabOrOpts } : tabOrOpts ?? {};
  if (opts.tab) url.searchParams.set("tab", opts.tab);
  if (opts.creator) url.searchParams.set("creator", opts.creator);
  if (opts.section) url.searchParams.set("section", opts.section);
  if (opts.queue) url.searchParams.set("queue", opts.queue);
  return url.toString();
}
