import { config } from "../config/env.js";
import { redactSecrets } from "../shared/security/redact.js";

export type OwnerApiErrorKind =
  | "not_configured"
  | "auth"
  | "disabled"
  | "rate_limited"
  | "not_found"
  | "upstream";

export class OwnerApiError extends Error {
  constructor(
    public readonly kind: OwnerApiErrorKind,
    public readonly status = 0
  ) {
    super(`owner api: ${kind}${status ? ` (${status})` : ""}`);
    this.name = "OwnerApiError";
  }
}

export type OwnerOrderItem = {
  kind: string;
  id: string;
  ref: string;
  status: string;
  label: string;
  amount_minor: number;
  currency: string;
  customer: string;
  created_at: string;
  updated_at: string;
};

export type OwnerStuckItem = {
  kind: string;
  id: string;
  ref: string;
  label: string;
  age_hours: number;
  amount_minor: number;
  currency: string;
  customer: string;
};

export type OwnerStuckReport = {
  thresholds: { booking_hours: number; customs_hours: number; physical_hours: number };
  counts: { bookings: number; customs: number; physical: number };
  items: OwnerStuckItem[];
};

export type OwnerDigest = {
  period: string;
  paid: {
    count: number;
    revenue: Array<{ currency: string; amount_minor: number; count: number }>;
  };
  previous?: {
    count: number;
    revenue: Array<{ currency: string; amount_minor: number; count: number }>;
  };
  by_kind: Array<{ kind: string; count: number }>;
  new_subscriptions: number;
  disputes_opened: number;
  open_disputes: number;
  failed_payments: number;
  dead_letter_jobs: number;
  stuck: { bookings: number; customs: number; physical: number };
};

export type OwnerHealth = {
  database_ok: boolean;
  dispute_table_ready: boolean;
  jobs_pending: number;
  jobs_failed_24h: number;
  oldest_pending_job_seconds: number;
  webhooks_stuck: number;
  failed_payments_15m: number;
  open_disputes: number;
  last_paid_at?: string;
  owner_push_enabled: boolean;
  owner_push_configured: boolean;
};

export type OwnerApiDeps = {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  secret?: string;
  timeoutMs?: number;
};

const OWNER_API_TIMEOUT_MS = 8000;

/** Read-only client for the site's /api/owner/*. The caller's numeric Telegram id is sent for server-side allowlisting. */
export async function ownerApiGet<T>(
  path: string,
  telegramId: string,
  query: Record<string, string | number | undefined> = {},
  deps: OwnerApiDeps = {}
): Promise<T> {
  const secret = deps.secret ?? config.ownerApiSecret;
  const base = (deps.baseUrl ?? config.siteBaseUrl).replace(/\/+$/, "");
  if (!secret || secret === "change-me" || !base) {
    throw new OwnerApiError("not_configured");
  }
  const url = new URL(`${base}${path}`);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(url, {
      method: "GET",
      redirect: "error",
      headers: {
        "X-Owner-Api-Secret": secret,
        "X-Owner-Telegram-Id": telegramId,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(deps.timeoutMs ?? OWNER_API_TIMEOUT_MS),
    });
  } catch (err) {
    console.warn("[ownerApi] request failed", redactSecrets(err));
    throw new OwnerApiError("upstream");
  }
  if (res.status === 401 || res.status === 403) throw new OwnerApiError("auth", res.status);
  if (res.status === 404) throw new OwnerApiError("not_found", res.status);
  if (res.status === 429) throw new OwnerApiError("rate_limited", res.status);
  if (res.status === 503) throw new OwnerApiError("disabled", res.status);
  if (!res.ok) throw new OwnerApiError("upstream", res.status);
  try {
    return (await res.json()) as T;
  } catch {
    throw new OwnerApiError("upstream", res.status);
  }
}

export async function fetchOrders(
  telegramId: string,
  q: { kind?: string; status?: string; limit?: number },
  deps?: OwnerApiDeps
): Promise<OwnerOrderItem[]> {
  const body = await ownerApiGet<{ items?: OwnerOrderItem[] }>(
    "/api/owner/orders",
    telegramId,
    q,
    deps
  );
  return Array.isArray(body.items) ? body.items : [];
}

export async function fetchDigest(
  telegramId: string,
  period: "daily" | "weekly",
  deps?: OwnerApiDeps
): Promise<OwnerDigest> {
  const body = await ownerApiGet<{ digest: OwnerDigest }>(
    "/api/owner/digest",
    telegramId,
    { period },
    deps
  );
  return body.digest;
}

export async function fetchStuck(
  telegramId: string,
  limit: number,
  deps?: OwnerApiDeps
): Promise<OwnerStuckReport> {
  const body = await ownerApiGet<{ stuck: OwnerStuckReport }>(
    "/api/owner/stuck",
    telegramId,
    { limit },
    deps
  );
  return body.stuck;
}

export async function fetchHealth(
  telegramId: string,
  deps?: OwnerApiDeps
): Promise<OwnerHealth> {
  const body = await ownerApiGet<{ health: OwnerHealth }>(
    "/api/owner/health-summary",
    telegramId,
    {},
    deps
  );
  return body.health;
}

/** Public readiness probe (no secret). */
export async function probeSiteReady(
  deps: { fetchImpl?: typeof fetch; baseUrl?: string } = {}
): Promise<boolean> {
  const base = (deps.baseUrl ?? config.siteBaseUrl).replace(/\/+$/, "");
  if (!base) return false;
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${base}/healthz?ready=1`, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function ownerApiErrorText(err: unknown): string {
  const kind = err instanceof OwnerApiError ? err.kind : "upstream";
  switch (kind) {
    case "not_configured":
      return "Доступ к данным сайта не настроен (нет OWNER_API_SECRET).";
    case "auth":
      return "Сайт отклонил запрос: проверь OWNER_API_SECRET и список владельцев.";
    case "disabled":
      return "Owner API на сайте выключен или не настроен.";
    case "rate_limited":
      return "Слишком много запросов к сайту. Повтори через минуту.";
    case "not_found":
      return "Данные не найдены.";
    default:
      return "Сайт сейчас недоступен. Повтори позже.";
  }
}
