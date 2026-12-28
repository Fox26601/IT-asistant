import { config } from "../config/env.js";

export type SiteApiResult = {
  ok: boolean;
  status: number;
  error?: string;
  data?: unknown;
};

const TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 300_000;

type CacheEntry = {
  result: SiteApiResult;
  expiresAt: number;
};

const ttlCache = new Map<string, CacheEntry>();

function siteConfigured(): boolean {
  return Boolean(config.siteBaseUrl && config.siteWebhookSecret);
}

function mapHttpError(status: number, body: unknown): string {
  if (status === 401) return "unauthorized";
  if (status === 400) {
    const err =
      body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error || "").trim()
        : "";
    return err || "question_required";
  }
  if (status === 429) return "rate_limited";
  if (status === 503) {
    const err =
      body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error || "")
        : "";
    return err === "not_configured" ? "not_configured" : "service_unavailable";
  }
  if (status === 404) return "not_found";
  return `http_${status}`;
}

function getCached(key: string): SiteApiResult | null {
  const entry = ttlCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    ttlCache.delete(key);
    return null;
  }
  return entry.result;
}

function setCached(key: string, result: SiteApiResult): void {
  if (!result.ok) return;
  ttlCache.set(key, {
    result,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

async function siteFetch(
  path: string,
  init: RequestInit = {}
): Promise<SiteApiResult> {
  if (!siteConfigured()) {
    return { ok: false, status: 0, error: "site_not_configured" };
  }

  const url = `${config.siteBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const headers = new Headers(init.headers || {});
    headers.set("x-webhook-secret", config.siteWebhookSecret);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const res = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });

    let data: unknown = undefined;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text.slice(0, 500) };
      }
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: mapHttpError(res.status, data),
        data,
      };
    }

    return { ok: true, status: res.status, data };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const aborted = /abort/i.test(msg);
    return {
      ok: false,
      status: 0,
      error: aborted ? "timeout" : "network_error",
      data: { detail: msg },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCatalog(): Promise<SiteApiResult> {
  const key = "catalog";
  const cached = getCached(key);
  if (cached) return cached;
  const result = await siteFetch("/api/sales-agent/catalog");
  setCached(key, result);
  return result;
}

export async function fetchAvailability(date: string): Promise<SiteApiResult> {
  const q = encodeURIComponent(date);
  return siteFetch(`/api/sales-agent/availability?date=${q}`);
}

export async function fetchPolicy(): Promise<SiteApiResult> {
  const key = "policy";
  const cached = getCached(key);
  if (cached) return cached;
  const result = await siteFetch("/api/sales-agent/policy");
  setCached(key, result);
  return result;
}

export async function fetchBookingStatus(
  orderId: string
): Promise<SiteApiResult> {
  const q = encodeURIComponent(orderId);
  return siteFetch(`/api/sales-agent/booking-status?order_id=${q}`);
}

export async function fetchCustomsStatus(
  requestId: string
): Promise<SiteApiResult> {
  const q = encodeURIComponent(requestId);
  return siteFetch(`/api/sales-agent/customs-status?request_id=${q}`);
}

export async function fetchCompatiblePractices(input: {
  creator_ids?: string[];
  creator_keys?: string[];
}): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/compatible-practices", {
    method: "POST",
    body: JSON.stringify({
      creator_ids: input.creator_ids || [],
      creator_keys: input.creator_keys || [],
    }),
  });
}

export type EscalationCreateInput = {
  question: string;
  topic?: string;
  proposed_answer?: string;
  context_excerpt?: string;
  session_id: string;
  practice_ids?: string[];
  /** Buyer / caller attribution for HF ban + forensics (fail-open if HF ignores). */
  client_ip?: string;
  telegram_user_id?: string;
  user_agent?: string;
  channel?: string;
};

export type EscalationStatusRow = {
  escalation_id: string;
  status: string;
  answer?: string | null;
  resolved_at?: string | null;
  session_id?: string;
  telegram_user_id?: string;
  question?: string;
  suppress_client_reply?: boolean;
};

export type EscalationFollowupRow = {
  escalation_id: string;
  status: string;
  question: string;
  answer?: string | null;
  session_id: string;
  telegram_user_id: string;
  suppress_client_reply?: boolean;
};

const AVAIL_PROBE_TTL_MS = 60_000;
let availCache: { value: boolean; expiresAt: number } | null = null;

/** Probe escalations API; 404 → unavailable. Cached ~60s. */
export async function escalationsAvailable(): Promise<boolean> {
  if (availCache && Date.now() < availCache.expiresAt) {
    return availCache.value;
  }
  if (!siteConfigured()) {
    availCache = { value: false, expiresAt: Date.now() + AVAIL_PROBE_TTL_MS };
    return false;
  }
  const result = await siteFetch(
    "/api/sales-agent/escalations?ids=__probe__"
  );
  // 404 / not_found = not deployed yet; other HTTP responses mean the route exists
  const final =
    result.error === "not_found" ||
    result.status === 404 ||
    result.error === "site_not_configured" ||
    result.error === "network_error" ||
    result.error === "timeout"
      ? false
      : true;
  availCache = { value: final, expiresAt: Date.now() + AVAIL_PROBE_TTL_MS };
  return final;
}

/** Build body + headers for HF escalation create (attribution for IP bans). */
export function buildEscalationCreatePayload(input: EscalationCreateInput): {
  headers: Record<string, string>;
  body: Record<string, unknown>;
} {
  const clientIp = String(input.client_ip || "").trim();
  const telegramUserId = String(input.telegram_user_id || "").trim();
  const userAgent = String(input.user_agent || "").trim();
  const channel = String(input.channel || "").trim();
  const headers: Record<string, string> = {};
  // HF stores these for permanent IP bans + attacker identity (HOR-96).
  if (clientIp) {
    headers["X-Client-IP"] = clientIp;
    headers["X-Forwarded-For"] = clientIp;
  }
  if (telegramUserId) {
    headers["X-Telegram-User-Id"] = telegramUserId;
  }
  if (userAgent) {
    headers["X-Client-User-Agent"] = userAgent.slice(0, 512);
  }
  if (channel) {
    headers["X-Client-Channel"] = channel.slice(0, 32);
  }
  return {
    headers,
    body: {
      question: input.question,
      topic: input.topic || "",
      proposed_answer: input.proposed_answer || "",
      context_excerpt: input.context_excerpt || "",
      session_id: input.session_id,
      practice_ids: input.practice_ids || [],
      ...(clientIp ? { client_ip: clientIp } : {}),
      ...(telegramUserId ? { telegram_user_id: telegramUserId } : {}),
      ...(userAgent ? { user_agent: userAgent } : {}),
      ...(channel ? { channel } : {}),
    },
  };
}

export async function createEscalation(
  input: EscalationCreateInput
): Promise<SiteApiResult> {
  const available = await escalationsAvailable();
  if (!available) {
    return { ok: false, status: 404, error: "not_available" };
  }
  const { headers, body } = buildEscalationCreatePayload(input);
  return siteFetch("/api/sales-agent/escalations", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

export async function checkEscalations(
  ids: string[]
): Promise<SiteApiResult> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (!unique.length) {
    return { ok: true, status: 200, data: [] };
  }
  const available = await escalationsAvailable();
  if (!available) {
    return { ok: false, status: 404, error: "not_available" };
  }
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 50) {
    batches.push(unique.slice(i, i + 50));
  }
  const rows: EscalationStatusRow[] = [];
  let lastStatus = 200;
  for (const batch of batches) {
    const q = encodeURIComponent(batch.join(","));
    const result = await siteFetch(
      `/api/sales-agent/escalations?ids=${q}`
    );
    lastStatus = result.status;
    if (!result.ok) return result;
    const data = result.data;
    if (Array.isArray(data)) {
      for (const row of data) {
        if (row && typeof row === "object") {
          rows.push(normalizeEscalationStatusRow(row as Record<string, unknown>));
        }
      }
    } else if (data && typeof data === "object" && "escalations" in data) {
      const list = (data as { escalations?: unknown }).escalations;
      if (Array.isArray(list)) {
        for (const row of list) {
          if (row && typeof row === "object") {
            rows.push(
              normalizeEscalationStatusRow(row as Record<string, unknown>)
            );
          }
        }
      }
    }
  }
  return { ok: true, status: lastStatus, data: rows };
}

function truthyFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    return v === "true" || v === "1" || v === "yes";
  }
  return false;
}

/** answer is only meaningful when status=answered (handoff contract). */
export function normalizeEscalationStatusRow(
  r: Record<string, unknown>
): EscalationStatusRow {
  const status = String(r.status || "");
  const answered = status.toLowerCase() === "answered";
  return {
    escalation_id: String(r.escalation_id || r.id || ""),
    status,
    answer: answered
      ? r.answer == null
        ? null
        : String(r.answer)
      : null,
    resolved_at: r.resolved_at == null ? null : String(r.resolved_at),
    session_id: String(r.session_id || "").trim(),
    telegram_user_id: String(r.telegram_user_id || "").trim(),
    question: String(r.question || "").trim(),
    suppress_client_reply: truthyFlag(r.suppress_client_reply),
  };
}

function rowsFromFollowupPayload(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) {
    return data.filter(
      (row): row is Record<string, unknown> =>
        Boolean(row) && typeof row === "object" && !Array.isArray(row)
    );
  }
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    for (const key of ["followups", "escalations", "items"]) {
      if (Array.isArray(obj[key])) return rowsFromFollowupPayload(obj[key]);
    }
  }
  return [];
}

export function normalizeEscalationFollowupRow(
  r: Record<string, unknown>
): EscalationFollowupRow {
  const status = String(r.status || "");
  const answered = status.toLowerCase() === "answered";
  return {
    escalation_id: String(r.escalation_id || r.id || "").trim(),
    status,
    question: String(r.question || "").trim(),
    answer: answered
      ? r.answer == null
        ? null
        : String(r.answer)
      : null,
    session_id: String(r.session_id || "").trim(),
    telegram_user_id: String(r.telegram_user_id || "").trim(),
    suppress_client_reply: truthyFlag(r.suppress_client_reply),
  };
}

/** Rebuild source. Does not read Neon. Never includes buyer_email. */
export async function fetchEscalationFollowups(): Promise<SiteApiResult> {
  const result = await siteFetch("/api/sales-agent/escalations/followups");
  if (!result.ok) return result;
  const rows = rowsFromFollowupPayload(result.data)
    .map(normalizeEscalationFollowupRow)
    .filter((row) => row.escalation_id);
  return { ok: true, status: result.status, data: rows };
}

/** Remove hard_limits / limits_text so the model cannot quote them to buyers. */
export function sanitizePolicyForModel(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const src = data as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === "hard_limits") continue;
    out[k] = stripSensitiveModelFields(v);
  }
  return out;
}

const SENSITIVE_MODEL_KEY_RE =
  /email|e_?mail|login|password|passwd|phone|telegram_?(id|user)?|kyc|ssn|passport|secret|token|admin_?(url|path|endpoint)?|internal_url|user_id|userid|account_id|wallet|iban|card|buyer_email|creator_email|limits_text|hard_limits/i;

/**
 * Deep-strip emails / logins / phones / admin fields from HF tool JSON
 * before it enters Gemini (booking/customs status, availability, practices).
 */
export function sanitizeSiteDataForModel(data: unknown): unknown {
  return stripSensitiveModelFields(data);
}

function stripSensitiveModelFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveModelFields);
  }
  if (!value || typeof value !== "object") {
    if (typeof value === "string" && /@/.test(value) && /\.[A-Za-z]{2,}/.test(value)) {
      // Drop bare email strings that appear as leaf values.
      if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value.trim())) {
        return "[redacted]";
      }
    }
    return value;
  }
  const obj = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_MODEL_KEY_RE.test(k)) continue;
    next[k] = stripSensitiveModelFields(v);
  }
  return next;
}

function stripLimitsText(value: unknown): unknown {
  return stripSensitiveModelFields(value);
}

/** Voice-safe HornyFans perimeter (docs/voice/API.md on site). */

export async function lookupCaller(phone: string): Promise<SiteApiResult> {
  const q = encodeURIComponent(phone);
  return siteFetch(`/api/sales-agent/caller-lookup?phone=${q}`);
}

export async function createCall(body: Record<string, unknown>): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/calls", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function postCallOutcome(
  callId: string,
  body: Record<string, unknown>
): Promise<SiteApiResult> {
  const id = encodeURIComponent(callId);
  return siteFetch(`/api/sales-agent/calls/${id}/outcome`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function createTicket(body: Record<string, unknown>): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/tickets", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function enqueueOperator(body: {
  call_id?: string;
  ticket_id?: string;
  reason?: string;
}): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/operator-queue", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function createPaymentHandoff(body: {
  call_id?: string;
  ticket_id?: string;
  intent?: string;
  delivery?: string;
  amount_usd_minor?: number;
  checkout_path?: string;
}): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/payment-handoff", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function getPaymentHandoff(id: string): Promise<SiteApiResult> {
  const q = encodeURIComponent(id);
  return siteFetch(`/api/sales-agent/payment-handoff/${q}`);
}

export async function createApproval(body: Record<string, unknown>): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/approvals", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function decideApproval(
  id: string,
  body: Record<string, unknown>
): Promise<SiteApiResult> {
  const q = encodeURIComponent(id);
  return siteFetch(`/api/sales-agent/approvals/${q}/decide`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function appendSiteAudit(body: Record<string, unknown>): Promise<SiteApiResult> {
  return siteFetch("/api/sales-agent/audit", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
