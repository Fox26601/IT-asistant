import { config } from "../config/env.js";
import { redactSecrets } from "../shared/security/redact.js";

export type OwnerApiErrorKind =
  | "not_configured"
  | "auth"
  | "disabled"
  | "write_disabled"
  | "rate_limited"
  | "not_found"
  | "already_consumed"
  | "already_submitted"
  | "state_conflict"
  | "invalid_transition"
  | "kyc_required"
  | "mail_not_configured"
  | "mail_send_failed"
  | "token_expired"
  | "bad_request"
  | "upstream";

export class OwnerApiError extends Error {
  constructor(
    public readonly kind: OwnerApiErrorKind,
    public readonly status = 0,
    public readonly code = ""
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
  is_test?: boolean;
  created_at: string;
  updated_at: string;
};

export type OwnerOrderDispute = {
  id: string;
  processor: string;
  kind: string;
  status: string;
  reason: string;
  amount_minor: number;
  currency: string;
  is_test?: boolean;
  response_due_at?: string;
  opened_at: string;
};

export type OwnerOrderDetail = OwnerOrderItem & {
  facts: Record<string, unknown>;
  disputes?: OwnerOrderDispute[];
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
  intake_pause?: IntakePauseStatus;
};

export type IntakeChannelState = {
  paused: boolean;
  pause_until?: string;
  reason?: string;
};

export type IntakePauseStatus = {
  bookings: IntakeChannelState;
  customs: IntakeChannelState;
};

function toChannelState(
  nested: unknown,
  pausedVal: unknown,
  untilVal: unknown,
  reasonVal: unknown
): IntakeChannelState {
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const o = nested as Record<string, unknown>;
    return {
      paused: Boolean(o.paused),
      ...(typeof o.pause_until === "string" && o.pause_until ? { pause_until: o.pause_until } : {}),
      ...(typeof o.reason === "string" && o.reason ? { reason: o.reason } : {}),
    };
  }
  return {
    paused: Boolean(pausedVal),
    ...(typeof untilVal === "string" && untilVal ? { pause_until: untilVal } : {}),
    ...(typeof reasonVal === "string" && reasonVal ? { reason: reasonVal } : {}),
  };
}

export function normalizeIntakeStatus(raw: unknown): IntakePauseStatus {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    bookings: toChannelState(o.bookings, o.bookings_paused, o.bookings_pause_until, o.bookings_reason),
    customs: toChannelState(o.customs, o.customs_paused, o.customs_pause_until, o.customs_reason),
  };
}

export type ActionButton = {
  label: string;
  token: string;
  action: string;
};

export type IssueActionInput = {
  action: string;
  object_type?: string;
  object_id?: string;
  payload?: Record<string, unknown>;
  ttl_minutes?: number;
};

export type IssueActionResult = {
  ok: boolean;
  token: string;
  step: number;
  requires_confirm: boolean;
  expires_at: string;
};

export type StepActionResult = {
  ok: boolean;
  executed: boolean;
  needs_confirm?: boolean;
  confirm_token?: string;
  action: string;
  object_type: string;
  object_id: string;
  status?: string;
  version?: number;
  expected_status?: string;
  expected_version?: number;
  preview?: Record<string, unknown>;
  expires_at?: string;
  next_actions?: ActionButton[];
};

export type ExecuteActionResult = {
  ok: boolean;
  executed: boolean;
  idempotent_replay?: boolean;
  action: string;
  object_type: string;
  object_id: string;
  status: string;
  version: number;
  preview?: Record<string, unknown>;
  next_actions?: ActionButton[];
};

export type AuditEntry = {
  id: string;
  actor_telegram_id: string;
  channel: string;
  action: string;
  object_type: string;
  object_id: string;
  outcome: string;
  reason?: string;
  created_at: string;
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

async function mapHttpError(res: Response): Promise<OwnerApiError> {
  let code = "";
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body?.error === "string") code = body.error.trim();
  } catch {
    /* non-json */
  }
  if (res.status === 401 || res.status === 403) return new OwnerApiError("auth", res.status, code);
  if (res.status === 404) return new OwnerApiError("not_found", res.status, code);
  if (res.status === 409) {
    if (code === "already_consumed") return new OwnerApiError("already_consumed", res.status, code);
    if (code === "already_submitted") return new OwnerApiError("already_submitted", res.status, code);
    if (code === "invalid_transition") return new OwnerApiError("invalid_transition", res.status, code);
    if (code === "kyc_required") return new OwnerApiError("kyc_required", res.status, code);
    return new OwnerApiError("state_conflict", res.status, code);
  }
  if (res.status === 410) return new OwnerApiError("token_expired", res.status, code);
  if (res.status === 400 || res.status === 422) return new OwnerApiError("bad_request", res.status, code);
  if (res.status === 429) return new OwnerApiError("rate_limited", res.status, code);
  if (res.status === 503) {
    if (code === "write_disabled") return new OwnerApiError("write_disabled", res.status, code);
    if (code === "mail_not_configured") return new OwnerApiError("mail_not_configured", res.status, code);
    return new OwnerApiError("disabled", res.status, code);
  }
  if (res.status === 502 && code === "mail_send_failed") {
    return new OwnerApiError("mail_send_failed", res.status, code);
  }
  return new OwnerApiError("upstream", res.status, code);
}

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
  if (!res.ok) throw await mapHttpError(res);
  try {
    return (await res.json()) as T;
  } catch {
    throw new OwnerApiError("upstream", res.status);
  }
}

/** Write client for /api/owner/actions/*. Never falls back to other secrets. */
export async function ownerApiPost<T>(
  path: string,
  telegramId: string,
  body: Record<string, unknown>,
  opts: { idempotencyKey?: string } = {},
  deps: OwnerApiDeps = {}
): Promise<T> {
  const secret = deps.secret ?? config.ownerApiSecret;
  const base = (deps.baseUrl ?? config.siteBaseUrl).replace(/\/+$/, "");
  if (!secret || secret === "change-me" || !base) {
    throw new OwnerApiError("not_configured");
  }
  const headers: Record<string, string> = {
    "X-Owner-Api-Secret": secret,
    "X-Owner-Telegram-Id": telegramId,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (opts.idempotencyKey) {
    headers["Idempotency-Key"] = opts.idempotencyKey;
  }
  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(`${base}${path}`, {
      method: "POST",
      redirect: "error",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(deps.timeoutMs ?? OWNER_API_TIMEOUT_MS),
    });
  } catch (err) {
    console.warn("[ownerApi] post failed", redactSecrets(err));
    throw new OwnerApiError("upstream");
  }
  if (!res.ok) throw await mapHttpError(res);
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

export async function fetchOrderDetail(
  telegramId: string,
  kind: string,
  id: string,
  deps?: OwnerApiDeps
): Promise<OwnerOrderDetail> {
  const body = await ownerApiGet<{ order?: OwnerOrderDetail }>(
    `/api/owner/orders/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
    telegramId,
    {},
    deps
  );
  if (!body.order) throw new OwnerApiError("not_found", 404);
  return body.order;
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
  const d = body.digest;
  if (d && d.intake_pause) {
    return { ...d, intake_pause: normalizeIntakeStatus(d.intake_pause) };
  }
  return d;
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

export async function fetchOwnerIntake(
  telegramId: string,
  deps?: OwnerApiDeps
): Promise<IntakePauseStatus> {
  const body = await ownerApiGet<{ intake: unknown }>(
    "/api/owner/intake",
    telegramId,
    {},
    deps
  );
  return normalizeIntakeStatus(body.intake);
}

export async function fetchOwnerAudit(
  telegramId: string,
  q: { object_type?: string; object_id?: string; limit?: number } = {},
  deps?: OwnerApiDeps
): Promise<AuditEntry[]> {
  const body = await ownerApiGet<{ items?: AuditEntry[] }>(
    "/api/owner/audit",
    telegramId,
    q,
    deps
  );
  return Array.isArray(body.items) ? body.items : [];
}

export async function issueOwnerAction(
  telegramId: string,
  input: IssueActionInput,
  deps?: OwnerApiDeps
): Promise<IssueActionResult> {
  const { ttl_minutes, ...rest } = input;
  const body: Record<string, unknown> = { ...rest };
  if (typeof ttl_minutes === "number" && Number.isFinite(ttl_minutes) && ttl_minutes > 0) {
    body.ttl_seconds = Math.round(ttl_minutes * 60);
  }
  return ownerApiPost<IssueActionResult>(
    "/api/owner/actions/issue",
    telegramId,
    body,
    {},
    deps
  );
}

export async function stepOwnerAction(
  telegramId: string,
  token: string,
  idempotencyKey?: string,
  deps?: OwnerApiDeps
): Promise<StepActionResult> {
  return ownerApiPost<StepActionResult>(
    "/api/owner/actions/step",
    telegramId,
    { token },
    { idempotencyKey },
    deps
  );
}

export async function executeOwnerAction(
  telegramId: string,
  token: string,
  idempotencyKey?: string,
  deps?: OwnerApiDeps
): Promise<ExecuteActionResult> {
  return ownerApiPost<ExecuteActionResult>(
    "/api/owner/actions/execute",
    telegramId,
    { token },
    { idempotencyKey },
    deps
  );
}

export type SupportThreadItem = {
  thread_id: string;
  customer: string;
  last_message_at: string;
  awaiting_hours: number;
  preview: string;
};

export type SupportStashItem = {
  kind: string;
  topic: string;
  customer: string;
  preview: string;
  created_at: string;
};

export type SupportEscalationItem = {
  id: string;
  assistant: string;
  topic: string;
  question: string;
  occurrences: number;
  last_seen_at: string;
};

export type SupportVoiceTicketItem = {
  id: string;
  kind: string;
  status: string;
  priority: string;
  subject: string;
  created_at: string;
};

export type SupportSummary = {
  generated_at: string;
  threads_awaiting: number;
  threads: SupportThreadItem[];
  stash_open: number;
  stash: SupportStashItem[];
  escalations_open: number;
  escalations: SupportEscalationItem[];
  voice_tickets_open: number;
  voice_tickets: SupportVoiceTicketItem[];
};

export type SupportThreadMessage = {
  role: "customer" | "support" | "system" | string;
  body: string;
  created_at: string;
};

export type SupportThreadDetail = {
  thread_id: string;
  customer: string;
  messages: SupportThreadMessage[];
};

function asList<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

export async function fetchSupportSummary(
  telegramId: string,
  deps?: OwnerApiDeps
): Promise<SupportSummary> {
  const body = await ownerApiGet<{ summary?: Partial<SupportSummary> }>(
    "/api/owner/support/summary",
    telegramId,
    {},
    deps
  );
  const s = body.summary ?? {};
  return {
    generated_at: typeof s.generated_at === "string" ? s.generated_at : "",
    threads_awaiting: Number(s.threads_awaiting) || 0,
    threads: asList<SupportThreadItem>(s.threads),
    stash_open: Number(s.stash_open) || 0,
    stash: asList<SupportStashItem>(s.stash),
    escalations_open: Number(s.escalations_open) || 0,
    escalations: asList<SupportEscalationItem>(s.escalations),
    voice_tickets_open: Number(s.voice_tickets_open) || 0,
    voice_tickets: asList<SupportVoiceTicketItem>(s.voice_tickets),
  };
}

export async function fetchSupportThread(
  telegramId: string,
  threadId: string,
  deps?: OwnerApiDeps
): Promise<SupportThreadDetail> {
  const body = await ownerApiGet<{ thread?: Partial<SupportThreadDetail> }>(
    `/api/owner/support/threads/${encodeURIComponent(threadId)}`,
    telegramId,
    {},
    deps
  );
  const t = body.thread ?? {};
  return {
    thread_id: typeof t.thread_id === "string" ? t.thread_id : threadId,
    customer: typeof t.customer === "string" ? t.customer : "",
    messages: asList<SupportThreadMessage>(t.messages),
  };
}

/** Customer address of an order or support thread, resolved by the site from its database. */
export async function fetchOrderRecipient(
  telegramId: string,
  kind: string,
  id: string,
  deps?: OwnerApiDeps
): Promise<string> {
  const body = await ownerApiGet<{ recipient?: unknown }>(
    `/api/owner/orders/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/recipient`,
    telegramId,
    {},
    deps
  );
  const recipient = typeof body.recipient === "string" ? body.recipient.trim().toLowerCase() : "";
  if (!recipient) throw new OwnerApiError("not_found", 404);
  return recipient;
}

/** Reports the delivery outcome of a mail the site authorized; the site records it once. */
export async function postMailResult(
  telegramId: string,
  draftId: string,
  outcome: "sent" | "failed",
  errorCode?: string,
  deps?: OwnerApiDeps
): Promise<void> {
  await ownerApiPost<{ ok: boolean }>(
    "/api/owner/mail/result",
    telegramId,
    {
      draft_id: draftId,
      outcome,
      error_code: outcome === "failed" ? (errorCode ?? "provider_error").slice(0, 64) : "",
    },
    {},
    deps
  );
}

export type DisputeArtifactSummary = {
  id: string;
  kind: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  blurred: boolean;
  created_at: string;
};

export type DisputeAuditEntry = {
  id: string;
  step: string;
  actor: string;
  created_at: string;
};

export type OwnerDisputeStatus = {
  id: string;
  processor: string;
  external_dispute_id: string;
  kind: string;
  status: string;
  contest_state: string;
  reason: string;
  amount_minor: number;
  currency: string;
  is_test?: boolean;
  order_id?: string;
  customer?: string;
  auto_contest_stopped: boolean;
  submission_idempotency_key?: string;
  submitted_at?: string;
  response_due_at?: string;
  opened_at: string;
  resolved_at?: string;
  retry_count: number;
  last_error?: string;
  admin_evidence_path: string;
  artifacts?: DisputeArtifactSummary[];
  recent_audit?: DisputeAuditEntry[];
  stop_button?: ActionButton;
  can_stop: boolean;
};

export async function fetchOwnerDispute(
  telegramId: string,
  disputeId: string,
  deps?: OwnerApiDeps
): Promise<OwnerDisputeStatus> {
  const body = await ownerApiGet<{ dispute?: OwnerDisputeStatus }>(
    `/api/owner/disputes/${encodeURIComponent(disputeId.trim())}`,
    telegramId,
    {},
    deps
  );
  if (!body.dispute) throw new OwnerApiError("not_found", 404);
  return body.dispute;
}

export type ModerationQueueItem = {
  id: string;
  status: string;
  version: number;
  reason: string;
  detail?: string;
  reporter?: string;
  created_at: string;
  content_id?: string;
  content_title?: string;
  content_kind?: string;
  content_published: boolean;
  creator_slug?: string;
  can_takedown: boolean;
  admin_path?: string;
  buttons?: ActionButton[];
};

export type ModerationQueue = {
  pending: number;
  items: ModerationQueueItem[];
  actions_enabled: boolean;
};

export type CreatorListItem = {
  id: string;
  slug: string;
  display_name: string;
  enabled: boolean;
  version: number;
  kyc_verified: boolean;
  kyc_verified_at?: string;
  kyc_under_review?: boolean;
  kyc_under_review_at?: string;
  kyc_reminded_at?: string;
  owner?: string;
  created_at: string;
  admin_path?: string;
  buttons?: ActionButton[];
  approve_blocked?: string;
};

export type CreatorList = {
  state: "pending" | "enabled";
  total: number;
  items: CreatorListItem[];
  actions_enabled: boolean;
};

/** Webcam / personal booking practice row (HF P2 GET detail + menu saves). */
export type BookingPracticeAudience = "any" | "men" | "women";

export type CreatorBookingPractice = {
  id?: string;
  title: string;
  description?: string;
  price_minor: number;
  active: boolean;
  offer_on_request?: boolean;
  buyer_audience?: BookingPracticeAudience;
};

/** Live tip-menu row (max 40 on save). */
export type CreatorTipMenuItem = {
  id?: string;
  label: string;
  price_minor: number;
  active: boolean;
  sort_order?: number;
};

/** Personal customs template (photo / video). */
export type CustomsTemplateKind = "photo" | "video";

export type CreatorCardImage = {
  key: string;
  url?: string;
};

export type CreatorCustomsTemplate = {
  id?: string;
  kind: CustomsTemplateKind;
  title: string;
  price_minor: number;
  active: boolean;
};

/** Shared group-practice catalog row (titles for opt-in). */
export type CreatorCustomsGroupCatalogItem = {
  id: string;
  title: string;
  description?: string;
  default_price_minor?: number;
};

/** Creator opt-in to a catalog practice (price + Top/Bottom). */
export type CreatorCustomsGroupOptIn = {
  practice_id: string;
  price_minor: number;
  can_top: boolean;
  can_bottom: boolean;
  active: boolean;
  title?: string;
  description?: string;
};

/** Own group packages (per-owner customs_group_package rows). */
export type CreatorCustomsGroupPackage = {
  id?: string;
  kind: CustomsTemplateKind;
  label: string;
  hint?: string;
  price_minor: number;
  role_giving: boolean;
  role_receiving: boolean;
};

/** Full creator cabinet DTO from HF GET /api/owner/creators/{id} (P0 read card). */
export type CreatorCabinetDetail = {
  id: string;
  slug: string;
  display_name: string;
  enabled: boolean;
  version: number;
  kyc_verified: boolean;
  kyc_verified_at?: string;
  kyc_under_review?: boolean;
  kyc_under_review_at?: string;
  kyc_rejected_at?: string;
  kyc_reminded_at?: string;
  owner?: string;
  created_at: string;
  admin_path?: string;
  buttons?: ActionButton[];
  approve_blocked?: string;
  tagline?: string;
  profile_bio?: string;
  bio?: string;
  location?: string;
  specs?: string;
  model_name?: string;
  model_gender?: string;
  model_gender_custom?: string;
  url_instagram?: string;
  url_twitter?: string;
  url_onlyfans?: string;
  url_fansly?: string;
  about_sort_order?: number;
  /** Public about-card visibility (distinct from KYC approve/disable). */
  about_card_enabled?: boolean;
  has_avatar?: boolean;
  has_banner?: boolean;
  avatar_url?: string;
  banner_url?: string;
  /** Card photo pool (≤5); cover is random on public render. */
  card_images?: CreatorCardImage[];
  webcam_booking_enabled?: boolean;
  webcam_booking_price_minor?: number;
  webcam_practices_count?: number;
  personal_practices_count?: number;
  webcam_boundaries?: string;
  webcam_practices?: CreatorBookingPractice[];
  personal_boundaries?: string;
  personal_practices?: CreatorBookingPractice[];
  personal_customs_count?: number;
  personal_customs_boundaries?: string;
  personal_templates?: CreatorCustomsTemplate[];
  group_optin?: boolean;
  group_optin_count?: number;
  group_catalog?: CreatorCustomsGroupCatalogItem[];
  group_optins?: CreatorCustomsGroupOptIn[];
  group_packages_count?: number;
  group_packages?: CreatorCustomsGroupPackage[];
  live_room_slug?: string;
  tip_menu_count?: number;
  tip_menu?: CreatorTipMenuItem[];
  admission_fiat_minor?: number;
  admission_token_minor?: number;
  payout_wallet_masked?: string;
  payout_network?: string;
  payout_has_extra_id?: boolean;
  /** Read-only earnings summary (S8) — HF P5 contract. */
  earnings?: CreatorEarningsSummary;
  /** P5 deep-link helpers (admin + hub section ids). */
  deep_links?: CreatorDeepLinks;
  /** true when body came from HF detail endpoint; false for list-field fallback. */
  detail_available: boolean;
  source: "hf" | "list_fallback";
  actions_enabled: boolean;
};

/** Ledger rollup row from HF GET detail `earnings.balances[]`. */
export type CreatorEarningsBalance = {
  currency: string;
  accrued_minor: number;
  paid_out_minor: number;
  payable_minor: number;
};

/** Accrual / payout ledger line (`earnings.recent` / `payouts_recent`). */
export type CreatorEarningsLine = {
  id: string;
  entry_type: string;
  amount_minor: number;
  currency: string;
  created_at: string;
  label?: string;
};

/** HF P5 `creator.earnings` (arrays never null when object present). */
export type CreatorEarningsSummary = {
  balances: CreatorEarningsBalance[];
  recent: CreatorEarningsLine[];
  payouts_recent: CreatorEarningsLine[];
  unpaid_minor: number;
  currency?: string;
  recent_count: number;
  needs_payout_wallet: boolean;
};

export const DEFAULT_HUB_SECTIONS: CreatorHubSections = {
  overview: "overview",
  profile: "profile",
  media: "media",
  booking: "booking",
  customs: "customs",
  live: "live",
  wallet: "wallet",
  earnings: "earnings",
};

export type CreatorHubSections = {
  overview: string;
  profile: string;
  media: string;
  booking: string;
  customs: string;
  live: string;
  wallet: string;
  earnings: string;
};

/** HF P5 `creator.deep_links`. */
export type CreatorDeepLinks = {
  admin: string;
  catalog_admin: string;
  collaboration_admin: string;
  hub_sections: CreatorHubSections;
};

function asOptionalString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function asOptionalBool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

function asOptionalNumber(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function normalizeAudience(raw: unknown): BookingPracticeAudience {
  return raw === "men" || raw === "women" ? raw : "any";
}

/** Normalize HF practice rows (webcam / personal) into the flat Mini App shape. */
export function normalizeBookingPractices(raw: unknown): CreatorBookingPractice[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorBookingPractice[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const title = asOptionalString(o.title) ?? "";
    const priceMinor =
      asOptionalNumber(o.price_minor) ??
      (asOptionalNumber(o.priceMinor) != null
        ? asOptionalNumber(o.priceMinor)
        : asOptionalNumber(o.price) != null
          ? Math.round((asOptionalNumber(o.price) as number) * 100)
          : 0);
    out.push({
      id: asOptionalString(o.id),
      title,
      description: asOptionalString(o.description) ?? "",
      price_minor: priceMinor ?? 0,
      active: o.active !== false,
      offer_on_request:
        o.offer_on_request === true ||
        o.offerOnRequestOnly === true ||
        o.offer_on_request_only === true,
      buyer_audience: normalizeAudience(o.buyer_audience ?? o.buyerAudience),
    });
  }
  return out;
}

/** Normalize HF card photo pool into { key, url? } rows (cap 5). */
export function normalizeCardImages(raw: unknown): CreatorCardImage[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorCardImage[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= 5) break;
    if (typeof item === "string") {
      const key = item.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ key });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const key =
      asOptionalString(o.key) ??
      asOptionalString(o.k) ??
      asOptionalString(o.storage_key) ??
      asOptionalString(o.storageKey);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      url: asOptionalString(o.url) ?? asOptionalString(o.thumb_url) ?? asOptionalString(o.thumbUrl),
    });
  }
  return out;
}

/** Normalize HF tip-menu items into the flat Mini App shape. */
export function normalizeTipMenuItems(raw: unknown): CreatorTipMenuItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorTipMenuItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const label = asOptionalString(o.label) ?? asOptionalString(o.title) ?? "";
    const priceMinor =
      asOptionalNumber(o.price_minor) ??
      asOptionalNumber(o.priceMinor) ??
      0;
    out.push({
      id: asOptionalString(o.id),
      label,
      price_minor: priceMinor ?? 0,
      active: o.active !== false,
      sort_order: asOptionalNumber(o.sort_order) ?? asOptionalNumber(o.sortOrder),
    });
  }
  return out;
}

function normalizeCustomsKind(raw: unknown): CustomsTemplateKind {
  return String(raw ?? "").toLowerCase() === "photo" ? "photo" : "video";
}

function priceMinorFromUnknown(o: Record<string, unknown>): number {
  const direct =
    asOptionalNumber(o.price_minor) ??
    asOptionalNumber(o.priceMinor) ??
    asOptionalNumber(o.custom_price_per_minute_minor) ??
    asOptionalNumber(o.default_price_minor) ??
    asOptionalNumber(o.defaultMinor);
  if (direct != null) return direct;
  const unit =
    asOptionalString(o.unit_price) ??
    asOptionalString(o.unitPrice) ??
    (typeof o.price === "string" || typeof o.price === "number" ? String(o.price) : undefined);
  if (unit != null) {
    const n = Number(String(unit).replace(",", "."));
    if (Number.isFinite(n)) return Math.round(n * 100);
  }
  return 0;
}

/** Normalize personal customs templates (photo/video). */
export function normalizeCustomsTemplates(raw: unknown): CreatorCustomsTemplate[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorCustomsTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    out.push({
      id: asOptionalString(o.id),
      kind: normalizeCustomsKind(o.kind),
      title: asOptionalString(o.title) ?? asOptionalString(o.label) ?? "",
      price_minor: priceMinorFromUnknown(o),
      active: o.active !== false,
    });
  }
  return out;
}

/** Normalize shared group-practice catalog rows. */
export function normalizeCustomsGroupCatalog(
  raw: unknown
): CreatorCustomsGroupCatalogItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorCustomsGroupCatalogItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const id = asOptionalString(o.id) ?? asOptionalString(o.practice_id) ?? asOptionalString(o.practiceId);
    if (!id) continue;
    out.push({
      id,
      title: asOptionalString(o.title) ?? asOptionalString(o.label) ?? "",
      description: asOptionalString(o.description) ?? asOptionalString(o.descriptionTxt) ?? "",
      default_price_minor: priceMinorFromUnknown(o) || undefined,
    });
  }
  return out;
}

/** Normalize creator group opt-in rows. */
export function normalizeCustomsGroupOptIns(raw: unknown): CreatorCustomsGroupOptIn[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorCustomsGroupOptIn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const practiceId =
      asOptionalString(o.practice_id) ??
      asOptionalString(o.practiceId) ??
      asOptionalString(o.id);
    if (!practiceId) continue;
    const canTop =
      o.can_top === true ||
      o.canTop === true ||
      o.role_giving === true ||
      o.roleGiving === true;
    const canBottom =
      o.can_bottom === true ||
      o.canBottom === true ||
      o.role_receiving === true ||
      o.roleReceiving === true;
    const selected =
      o.active !== false &&
      o.selected !== false &&
      o.checked !== false &&
      (o.offered !== false);
    out.push({
      practice_id: practiceId,
      price_minor: priceMinorFromUnknown(o),
      can_top: canTop,
      can_bottom: canBottom,
      active: selected,
      title: asOptionalString(o.title) ?? asOptionalString(o.label),
      description: asOptionalString(o.description) ?? asOptionalString(o.descriptionTxt),
    });
  }
  return out;
}

/** Normalize own group packages. */
export function normalizeCustomsGroupPackages(
  raw: unknown
): CreatorCustomsGroupPackage[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CreatorCustomsGroupPackage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    out.push({
      id: asOptionalString(o.id),
      kind: normalizeCustomsKind(o.kind),
      label: asOptionalString(o.label) ?? asOptionalString(o.title) ?? "",
      hint: asOptionalString(o.hint) ?? "",
      price_minor: priceMinorFromUnknown(o),
      role_giving:
        o.role_giving === true || o.roleGiving === true || o.can_top === true || o.canTop === true,
      role_receiving:
        o.role_receiving === true ||
        o.roleReceiving === true ||
        o.can_bottom === true ||
        o.canBottom === true,
    });
  }
  return out;
}

/** Normalize HF earnings.balances[] (empty array when missing/invalid). */
export function normalizeEarningsBalances(raw: unknown): CreatorEarningsBalance[] {
  if (!Array.isArray(raw)) return [];
  const out: CreatorEarningsBalance[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const currency = asOptionalString(o.currency) ?? "USD";
    out.push({
      currency,
      accrued_minor: asOptionalNumber(o.accrued_minor) ?? 0,
      paid_out_minor: asOptionalNumber(o.paid_out_minor) ?? 0,
      payable_minor: asOptionalNumber(o.payable_minor) ?? 0,
    });
  }
  return out;
}

/** Normalize HF earnings.recent / payouts_recent lines (contract fields only). */
export function normalizeEarningsLines(raw: unknown): CreatorEarningsLine[] {
  if (!Array.isArray(raw)) return [];
  const out: CreatorEarningsLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const id = asOptionalString(o.id) ?? "";
    const entryType = asOptionalString(o.entry_type) ?? "";
    const amount = asOptionalNumber(o.amount_minor) ?? 0;
    const currency = asOptionalString(o.currency) ?? "USD";
    const createdAt = asOptionalString(o.created_at) ?? "";
    if (!id && !entryType && !createdAt && amount === 0) continue;
    out.push({
      id,
      entry_type: entryType,
      amount_minor: amount,
      currency,
      created_at: createdAt,
      ...(asOptionalString(o.label) ? { label: asOptionalString(o.label) } : {}),
    });
  }
  return out;
}

/** Largest payable across balances (HF unpaid_minor semantics). */
function highlightPayable(balances: CreatorEarningsBalance[]): {
  unpaid_minor: number;
  currency?: string;
} {
  let unpaid = 0;
  let currency: string | undefined;
  for (const b of balances) {
    const p = Number(b.payable_minor) || 0;
    if (p > unpaid) {
      unpaid = p;
      currency = b.currency;
    }
  }
  return { unpaid_minor: unpaid, currency };
}

/**
 * Flatten nested HF earnings into Mini App summary.
 * Prefer top-level unpaid_minor / currency / recent_count / needs_payout_wallet.
 */
export function normalizeEarningsSummary(raw: unknown): CreatorEarningsSummary | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const balances = normalizeEarningsBalances(rec.balances);
  const recent = normalizeEarningsLines(rec.recent);
  const payoutsRecent = normalizeEarningsLines(rec.payouts_recent);
  const highlight = highlightPayable(balances);
  const unpaid = asOptionalNumber(rec.unpaid_minor) ?? highlight.unpaid_minor;
  const currency = asOptionalString(rec.currency) ?? highlight.currency;
  const recentCount = asOptionalNumber(rec.recent_count) ?? recent.length;
  const needsWallet =
    asOptionalBool(rec.needs_payout_wallet) ?? false;
  return {
    balances,
    recent,
    payouts_recent: payoutsRecent,
    unpaid_minor: unpaid,
    ...(currency ? { currency } : {}),
    recent_count: recentCount,
    needs_payout_wallet: needsWallet,
  };
}

/** Normalize HF `deep_links` (fall back to admin_path + default hub_sections). */
export function normalizeCreatorDeepLinks(
  raw: unknown,
  adminPath?: string
): CreatorDeepLinks | undefined {
  const rec = asRecord(raw);
  const admin =
    asOptionalString(rec?.admin) ??
    asOptionalString(adminPath) ??
    "";
  if (!rec && !admin) return undefined;
  const hubRaw = asRecord(rec?.hub_sections) ?? {};
  const hub_sections = {
    overview: asOptionalString(hubRaw.overview) ?? DEFAULT_HUB_SECTIONS.overview,
    profile: asOptionalString(hubRaw.profile) ?? DEFAULT_HUB_SECTIONS.profile,
    media: asOptionalString(hubRaw.media) ?? DEFAULT_HUB_SECTIONS.media,
    booking: asOptionalString(hubRaw.booking) ?? DEFAULT_HUB_SECTIONS.booking,
    customs: asOptionalString(hubRaw.customs) ?? DEFAULT_HUB_SECTIONS.customs,
    live: asOptionalString(hubRaw.live) ?? DEFAULT_HUB_SECTIONS.live,
    wallet: asOptionalString(hubRaw.wallet) ?? DEFAULT_HUB_SECTIONS.wallet,
    earnings: asOptionalString(hubRaw.earnings) ?? DEFAULT_HUB_SECTIONS.earnings,
  };
  return {
    admin: admin || asOptionalString(rec?.admin) || "",
    catalog_admin: asOptionalString(rec?.catalog_admin) ?? admin,
    collaboration_admin: asOptionalString(rec?.collaboration_admin) ?? admin,
    hub_sections,
  };
}

/**
 * HF GET detail nests profile/media/webcam/live/customs/wallet.
 * Mini App + tests use a flat cabinet DTO; flatten nested blocks when present.
 */
export function flattenCreatorCabinetRaw(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const profile = asRecord(raw.profile) ?? {};
  const media = asRecord(raw.media) ?? {};
  const webcam = asRecord(raw.webcam) ?? {};
  const live = asRecord(raw.live) ?? {};
  const customs = asRecord(raw.customs) ?? {};
  const wallet = asRecord(raw.wallet) ?? {};
  const earningsFlat = normalizeEarningsSummary(raw.earnings);
  const adminPath = asOptionalString(raw.admin_path);
  const deepLinks = normalizeCreatorDeepLinks(raw.deep_links, adminPath);
  const groupOptInCount = asOptionalNumber(
    customs.group_optin_active ?? customs.group_optin_count ?? customs.optin_active
  );
  const webcamPractices = normalizeBookingPractices(raw.webcam_practices ?? webcam.practices);
  const personalPractices = normalizeBookingPractices(
    raw.personal_practices ?? webcam.personal_practices
  );
  const tipMenu = normalizeTipMenuItems(raw.tip_menu ?? live.tip_menu ?? live.tip_menu_items);
  const cardImages =
    normalizeCardImages(raw.card_images) ??
    normalizeCardImages(media.card_images) ??
    normalizeCardImages(media.card_image_pool) ??
    normalizeCardImages(raw.card_image_keys) ??
    normalizeCardImages(media.card_image_keys);
  const personalTemplates = normalizeCustomsTemplates(
    raw.personal_templates ?? customs.personal_templates ?? customs.templates
  );
  const groupCatalog = normalizeCustomsGroupCatalog(
    raw.group_catalog ?? customs.group_catalog ?? customs.catalog
  );
  const groupOptIns = normalizeCustomsGroupOptIns(
    raw.group_optins ??
      raw.group_optin ??
      customs.group_optins ??
      customs.group_optin ??
      customs.optins
  );
  const groupPackages = normalizeCustomsGroupPackages(
    raw.group_packages ??
      customs.group_packages ??
      customs.own_packages ??
      customs.packages ??
      customs.ownGroupRows
  );
  const groupPackagesCount = asOptionalNumber(
    raw.group_packages_count ??
      customs.packages_active ??
      customs.packages_total ??
      customs.own_packages_active ??
      (groupPackages ? groupPackages.length : undefined)
  );
  return {
    ...raw,
    tagline: raw.tagline ?? profile.tagline,
    bio: raw.bio ?? profile.bio,
    profile_bio: raw.profile_bio ?? profile.profile_bio,
    specs: raw.specs ?? profile.specs,
    location: raw.location ?? profile.location,
    model_name: raw.model_name ?? profile.model_name,
    model_gender: raw.model_gender ?? profile.model_gender,
    model_gender_custom: raw.model_gender_custom ?? profile.model_gender_custom,
    url_instagram: raw.url_instagram ?? profile.url_instagram,
    url_twitter: raw.url_twitter ?? profile.url_twitter,
    url_onlyfans: raw.url_onlyfans ?? profile.url_onlyfans,
    url_fansly: raw.url_fansly ?? profile.url_fansly,
    about_sort_order: raw.about_sort_order ?? profile.about_sort_order,
    about_card_enabled:
      asOptionalBool(raw.about_card_enabled) ??
      asOptionalBool(profile.about_card_enabled) ??
      asOptionalBool(profile.card_enabled) ??
      asOptionalBool(raw.card_enabled),
    has_avatar: raw.has_avatar ?? media.has_avatar,
    has_banner: raw.has_banner ?? media.has_banner,
    avatar_url: raw.avatar_url ?? media.avatar_url,
    banner_url: raw.banner_url ?? media.banner_url,
    ...(cardImages ? { card_images: cardImages } : {}),
    webcam_booking_enabled: raw.webcam_booking_enabled ?? webcam.enabled,
    webcam_booking_price_minor: raw.webcam_booking_price_minor ?? webcam.base_price_minor,
    webcam_practices_count:
      raw.webcam_practices_count ??
      webcam.practices_active ??
      webcam.practices_total ??
      (webcamPractices ? webcamPractices.filter((p) => p.active).length : undefined),
    personal_practices_count:
      raw.personal_practices_count ??
      webcam.personal_practices_active ??
      webcam.personal_practices_total ??
      (personalPractices ? personalPractices.filter((p) => p.active).length : undefined),
    webcam_boundaries: raw.webcam_boundaries ?? webcam.boundaries,
    ...(webcamPractices ? { webcam_practices: webcamPractices } : {}),
    personal_boundaries:
      raw.personal_boundaries ?? webcam.personal_boundaries ?? webcam.personal_practices_boundaries,
    ...(personalPractices ? { personal_practices: personalPractices } : {}),
    personal_customs_count:
      raw.personal_customs_count ??
      customs.personal_active ??
      customs.personal_total ??
      (personalTemplates ? personalTemplates.filter((t) => t.active).length : undefined),
    personal_customs_boundaries:
      raw.personal_customs_boundaries ??
      customs.personal_customs_boundaries ??
      customs.personal_boundaries ??
      customs.boundaries,
    ...(personalTemplates ? { personal_templates: personalTemplates } : {}),
    group_optin:
      typeof raw.group_optin === "boolean"
        ? raw.group_optin
        : typeof customs.group_optin === "boolean"
          ? customs.group_optin
          : groupOptInCount !== undefined
            ? groupOptInCount > 0
            : groupOptIns
              ? groupOptIns.some((o) => o.active)
              : undefined,
    group_optin_count:
      asOptionalNumber(raw.group_optin_count) ??
      groupOptInCount ??
      (groupOptIns ? groupOptIns.filter((o) => o.active).length : undefined),
    ...(groupCatalog ? { group_catalog: groupCatalog } : {}),
    ...(groupOptIns ? { group_optins: groupOptIns } : {}),
    group_packages_count: groupPackagesCount,
    ...(groupPackages ? { group_packages: groupPackages } : {}),
    live_room_slug: raw.live_room_slug ?? live.room_slug,
    tip_menu_count:
      raw.tip_menu_count ??
      live.tip_menu_active ??
      live.tip_menu_total ??
      (tipMenu ? tipMenu.filter((t) => t.active).length : undefined),
    ...(tipMenu ? { tip_menu: tipMenu } : {}),
    admission_fiat_minor: raw.admission_fiat_minor ?? live.admission_fiat_minor,
    admission_token_minor: raw.admission_token_minor ?? live.admission_token_minor,
    payout_wallet_masked: raw.payout_wallet_masked ?? wallet.address_masked,
    payout_network: raw.payout_network ?? wallet.ticker,
    payout_has_extra_id:
      asOptionalBool(raw.payout_has_extra_id) ??
      asOptionalBool(wallet.has_extra_id) ??
      asOptionalBool(wallet.has_extra),
    ...(earningsFlat ? { earnings: earningsFlat } : {}),
    ...(deepLinks ? { deep_links: deepLinks } : {}),
  };
}

function normalizeCreatorButtons(raw: unknown): ActionButton[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  const out: ActionButton[] = [];
  for (const b of raw) {
    if (!b || typeof b !== "object" || Array.isArray(b)) continue;
    const o = b as Record<string, unknown>;
    const label = asOptionalString(o.label);
    const token = asOptionalString(o.token);
    const action = asOptionalString(o.action);
    if (label && token && action) out.push({ label, token, action });
  }
  return out.length ? out : undefined;
}

/** Builds a read-only Обзор card from pending/enabled list fields when HF detail is missing. */
export function creatorDetailFromListItem(
  item: CreatorListItem,
  actionsEnabled: boolean
): CreatorCabinetDetail {
  return {
    id: item.id,
    slug: item.slug,
    display_name: item.display_name,
    enabled: item.enabled,
    version: Number(item.version) || 0,
    kyc_verified: item.kyc_verified === true,
    kyc_verified_at: item.kyc_verified_at,
    kyc_under_review: item.kyc_under_review === true,
    kyc_under_review_at: item.kyc_under_review_at,
    kyc_reminded_at: item.kyc_reminded_at,
    owner: item.owner,
    created_at: item.created_at,
    admin_path: item.admin_path,
    buttons: item.buttons,
    approve_blocked: item.approve_blocked,
    detail_available: false,
    source: "list_fallback",
    actions_enabled: actionsEnabled,
  };
}

export function normalizeCreatorCabinetDetail(
  raw: Partial<CreatorCabinetDetail> & Record<string, unknown>,
  opts: { actionsEnabled?: boolean; source?: "hf" | "list_fallback" } = {}
): CreatorCabinetDetail {
  const flat = flattenCreatorCabinetRaw(raw as Record<string, unknown>);
  return {
    id: String(flat.id ?? ""),
    slug: String(flat.slug ?? ""),
    display_name: String(flat.display_name ?? ""),
    enabled: flat.enabled === true,
    version: Number(flat.version) || 0,
    kyc_verified: flat.kyc_verified === true,
    kyc_verified_at: asOptionalString(flat.kyc_verified_at),
    kyc_under_review: flat.kyc_under_review === true || Boolean(flat.kyc_under_review_at),
    kyc_under_review_at: asOptionalString(flat.kyc_under_review_at),
    kyc_rejected_at: asOptionalString(flat.kyc_rejected_at),
    kyc_reminded_at: asOptionalString(flat.kyc_reminded_at),
    owner: asOptionalString(flat.owner),
    created_at: asOptionalString(flat.created_at) ?? "",
    admin_path: asOptionalString(flat.admin_path),
    buttons: normalizeCreatorButtons(flat.buttons),
    approve_blocked: asOptionalString(flat.approve_blocked),
    tagline: asOptionalString(flat.tagline),
    profile_bio: asOptionalString(flat.profile_bio),
    bio: asOptionalString(flat.bio),
    location: asOptionalString(flat.location),
    specs: asOptionalString(flat.specs),
    model_name: asOptionalString(flat.model_name),
    model_gender: asOptionalString(flat.model_gender),
    model_gender_custom: asOptionalString(flat.model_gender_custom),
    url_instagram: asOptionalString(flat.url_instagram),
    url_twitter: asOptionalString(flat.url_twitter),
    url_onlyfans: asOptionalString(flat.url_onlyfans),
    url_fansly: asOptionalString(flat.url_fansly),
    about_sort_order: asOptionalNumber(flat.about_sort_order),
    about_card_enabled: asOptionalBool(flat.about_card_enabled),
    has_avatar: asOptionalBool(flat.has_avatar) ?? Boolean(flat.avatar_url),
    has_banner: asOptionalBool(flat.has_banner) ?? Boolean(flat.banner_url),
    avatar_url: asOptionalString(flat.avatar_url),
    banner_url: asOptionalString(flat.banner_url),
    card_images: normalizeCardImages(flat.card_images) ?? [],
    webcam_booking_enabled: asOptionalBool(flat.webcam_booking_enabled),
    webcam_booking_price_minor: asOptionalNumber(flat.webcam_booking_price_minor),
    webcam_practices_count: asOptionalNumber(flat.webcam_practices_count),
    personal_practices_count: asOptionalNumber(flat.personal_practices_count),
    webcam_boundaries: asOptionalString(flat.webcam_boundaries) ?? "",
    webcam_practices: normalizeBookingPractices(flat.webcam_practices) ?? [],
    personal_boundaries: asOptionalString(flat.personal_boundaries) ?? "",
    personal_practices: normalizeBookingPractices(flat.personal_practices) ?? [],
    personal_customs_count: asOptionalNumber(flat.personal_customs_count),
    personal_customs_boundaries: asOptionalString(flat.personal_customs_boundaries) ?? "",
    personal_templates: normalizeCustomsTemplates(flat.personal_templates) ?? [],
    group_optin: asOptionalBool(flat.group_optin),
    group_optin_count: asOptionalNumber(flat.group_optin_count),
    group_catalog: normalizeCustomsGroupCatalog(flat.group_catalog) ?? [],
    group_optins: normalizeCustomsGroupOptIns(flat.group_optins) ?? [],
    group_packages_count: asOptionalNumber(flat.group_packages_count),
    group_packages: normalizeCustomsGroupPackages(flat.group_packages) ?? [],
    live_room_slug: asOptionalString(flat.live_room_slug),
    tip_menu_count: asOptionalNumber(flat.tip_menu_count),
    tip_menu: normalizeTipMenuItems(flat.tip_menu) ?? [],
    admission_fiat_minor: asOptionalNumber(flat.admission_fiat_minor),
    admission_token_minor: asOptionalNumber(flat.admission_token_minor),
    payout_wallet_masked: asOptionalString(flat.payout_wallet_masked),
    payout_network: asOptionalString(flat.payout_network),
    payout_has_extra_id: asOptionalBool(flat.payout_has_extra_id),
    earnings: normalizeEarningsSummary(flat.earnings),
    deep_links: normalizeCreatorDeepLinks(
      flat.deep_links,
      asOptionalString(flat.admin_path)
    ),
    detail_available: opts.source === "list_fallback" ? false : true,
    source: opts.source ?? "hf",
    actions_enabled: opts.actionsEnabled === true || flat.actions_enabled === true,
  };
}

/**
 * HF GET /api/owner/creators/{id}. Throws OwnerApiError(not_found) when absent.
 * Callers should fall back to list fields for P0 until the HF PR is live.
 */
export async function fetchCreatorDetail(
  telegramId: string,
  creatorId: string,
  deps?: OwnerApiDeps
): Promise<CreatorCabinetDetail> {
  const body = await ownerApiGet<
    Partial<CreatorCabinetDetail> & {
      creator?: Partial<CreatorCabinetDetail> & Record<string, unknown>;
      actions_enabled?: boolean;
    }
  >(`/api/owner/creators/${encodeURIComponent(creatorId)}`, telegramId, {}, deps);
  const nested =
    body.creator && typeof body.creator === "object" && !Array.isArray(body.creator)
      ? body.creator
      : null;
  const raw = (nested ?? body) as Partial<CreatorCabinetDetail> & Record<string, unknown>;
  if (!asOptionalString(raw.id) && !asOptionalString(raw.slug)) {
    throw new OwnerApiError("not_found", 404);
  }
  return normalizeCreatorCabinetDetail(
    { ...raw, id: String(raw.id ?? creatorId) },
    {
      source: "hf",
      actionsEnabled:
        body.actions_enabled === true ||
        raw.actions_enabled === true ||
        Boolean(nested && nested.actions_enabled === true),
    }
  );
}

export type CreatorMediaUploadKind = "avatar" | "banner" | "card_pool";

export type CreatorMediaUploadResult = {
  ok: boolean;
  storage_key: string;
  url?: string;
  kind?: string;
};

/** Map Mini App / handoff kind → HF multipart `purpose` (avatar|card|banner). */
export function creatorMediaUploadPurpose(kind: CreatorMediaUploadKind): "avatar" | "card" | "banner" {
  if (kind === "banner") return "banner";
  if (kind === "card_pool") return "card";
  return "avatar";
}

/**
 * HF multipart upload for creator card media (P4).
 * POST /api/owner/creators/{id}/media — fields: file, purpose=avatar|card|banner.
 * Response: { key, purpose, path, … }; then issue creator.media.* with that key.
 */
export async function uploadCreatorMedia(
  telegramId: string,
  creatorId: string,
  input: {
    kind: CreatorMediaUploadKind;
    bytes: Uint8Array | Buffer;
    filename?: string;
    contentType?: string;
  },
  deps?: OwnerApiDeps
): Promise<CreatorMediaUploadResult> {
  const secret = deps?.secret ?? config.ownerApiSecret;
  const base = (deps?.baseUrl ?? config.siteBaseUrl).replace(/\/+$/, "");
  if (!secret || secret === "change-me" || !base) {
    throw new OwnerApiError("not_configured");
  }
  const purpose = creatorMediaUploadPurpose(input.kind);
  const form = new FormData();
  // Copy into a fresh ArrayBuffer-backed view so Blob length matches the image bytes.
  const copy = Uint8Array.from(input.bytes);
  const blob = new Blob([copy], {
    type: input.contentType || "image/jpeg",
  });
  form.append("file", blob, input.filename || "photo.jpg");
  form.append("purpose", purpose);
  if (input.filename) form.append("filename", input.filename);
  if (input.contentType) form.append("content_type", input.contentType);
  let res: Response;
  try {
    res = await (deps?.fetchImpl ?? fetch)(
      `${base}/api/owner/creators/${encodeURIComponent(creatorId)}/media`,
      {
        method: "POST",
        redirect: "error",
        headers: {
          "X-Owner-Api-Secret": secret,
          "X-Owner-Telegram-Id": telegramId,
          Accept: "application/json",
        },
        body: form,
        signal: AbortSignal.timeout(deps?.timeoutMs ?? 60_000),
      }
    );
  } catch (err) {
    console.warn("[ownerApi] media upload failed", redactSecrets(err));
    throw new OwnerApiError("upstream");
  }
  if (!res.ok) throw await mapHttpError(res);
  let body: Partial<CreatorMediaUploadResult> & {
    key?: string;
    storageKey?: string;
    path?: string;
    purpose?: string;
  };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    throw new OwnerApiError("upstream", res.status);
  }
  const storageKey =
    (typeof body.storage_key === "string" && body.storage_key.trim()) ||
    (typeof body.key === "string" && body.key.trim()) ||
    (typeof body.storageKey === "string" && body.storageKey.trim()) ||
    "";
  if (!storageKey) throw new OwnerApiError("upstream", res.status, "missing_storage_key");
  const siteBase = base;
  const pathUrl =
    typeof body.path === "string" && body.path.trim()
      ? body.path.startsWith("http")
        ? body.path.trim()
        : `${siteBase}${body.path.startsWith("/") ? "" : "/"}${body.path.trim()}`
      : undefined;
  return {
    ok: true,
    storage_key: storageKey,
    url: typeof body.url === "string" ? body.url : pathUrl,
    kind: typeof body.purpose === "string" ? body.purpose : input.kind,
  };
}

/** Strict allowlist for creator media thumbs on SITE_BASE_URL (/media/…). */
export function validateCreatorMediaUrl(
  rawUrl: string | undefined,
  allowedSiteBaseUrl: string
): { ok: true; url: URL } | { ok: false; reason: string } {
  const candidate = (rawUrl ?? "").trim();
  const baseStr = allowedSiteBaseUrl.trim().replace(/\/+$/, "");
  if (!candidate || !baseStr) return { ok: false, reason: "missing_url_or_base" };
  let target: URL;
  let allowed: URL;
  try {
    target = new URL(candidate, baseStr.endsWith("/") ? baseStr : `${baseStr}/`);
    allowed = new URL(baseStr);
  } catch {
    return { ok: false, reason: "malformed_url" };
  }
  if (target.username || target.password) return { ok: false, reason: "userinfo_forbidden" };
  if (target.protocol !== "https:" && !(allowed.protocol === "http:" && target.protocol === "http:")) {
    return { ok: false, reason: "protocol_forbidden" };
  }
  if (target.origin !== allowed.origin) return { ok: false, reason: "origin_mismatch" };
  if (!target.pathname.startsWith("/media/")) return { ok: false, reason: "path_not_allowed" };
  return { ok: true, url: target };
}

export async function fetchModerationQueue(
  telegramId: string,
  limit = 10,
  deps?: OwnerApiDeps
): Promise<ModerationQueue> {
  const body = await ownerApiGet<Partial<ModerationQueue>>(
    "/api/owner/moderation/queue",
    telegramId,
    { limit },
    deps
  );
  return {
    pending: Number(body.pending) || 0,
    items: asList<ModerationQueueItem>(body.items),
    actions_enabled: body.actions_enabled === true,
  };
}

export async function fetchPendingCreators(
  telegramId: string,
  state: "pending" | "enabled" = "pending",
  limit = 10,
  deps?: OwnerApiDeps
): Promise<CreatorList> {
  const body = await ownerApiGet<Partial<CreatorList>>(
    "/api/owner/creators/pending",
    telegramId,
    { state, limit },
    deps
  );
  return {
    state: body.state === "enabled" ? "enabled" : "pending",
    total: Number(body.total) || 0,
    items: asList<CreatorListItem>(body.items),
    actions_enabled: body.actions_enabled === true,
  };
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

/** HF owner media upload `error` codes → RU copy (POST …/creators/{id}/media). */
export function ownerMediaUploadErrorText(code: string): string | null {
  switch ((code || "").trim()) {
    case "not_found":
      return "Профиль креатора не найден на сайте.";
    case "invalid_purpose":
      return "Некорректный тип медиа (нужен purpose: avatar|card|banner).";
    case "file_required":
      return "Нужен файл изображения.";
    case "invalid_form":
      return "Некорректная multipart-форма загрузки.";
    case "unsupported_upload_type":
      return "Неподдерживаемый тип файла — используй JPEG, PNG, WebP или GIF.";
    case "heic_not_web_safe":
      return "HEIC не поддерживается — сохрани фото как JPEG/PNG.";
    case "storage_not_configured":
      return "Хранилище сайта не настроено — загрузка недоступна.";
    case "empty_file":
      return "Пустой файл.";
    case "payload_too_large":
      return "Файл слишком большой для сайта (макс 16 МБ).";
    case "invalid_upload_body":
      return "Не удалось прочитать файл загрузки.";
    case "write_disabled":
      return "Запись на сайте временно отключена (OWNER_WRITE_ENABLED=false).";
    case "invalid_transition":
      return "Для этого креатора нельзя менять медиа (непубличный slug).";
    default:
      return null;
  }
}

export function ownerApiErrorText(err: unknown): string {
  const kind = err instanceof OwnerApiError ? err.kind : "upstream";
  const code = err instanceof OwnerApiError ? err.code : "";
  const mediaMsg = ownerMediaUploadErrorText(code);
  if (mediaMsg) return mediaMsg;
  switch (kind) {
    case "not_configured":
      return "Доступ к данным сайта не настроен (нет OWNER_API_SECRET).";
    case "auth":
      return "Сайт отклонил запрос: проверь OWNER_API_SECRET и список владельцев.";
    case "write_disabled":
      return code === "writes_disabled"
        ? "🛑 Запись AI-эскалаций выключена (OWNER_AI_ESCALATION_WRITE_ENABLED=false)."
        : "Запись на сайте временно отключена (OWNER_WRITE_ENABLED=false).";
    case "disabled":
      return "Owner API на сайте выключен или не настроен.";
    case "rate_limited":
      return "Слишком много запросов к сайту. Повтори через минуту.";
    case "not_found":
      return "Профиль или данные на сайте не найдены.";
    case "already_consumed":
      return "Это действие уже выполнено ранее.";
    case "already_submitted":
      return "Доказательства уже отправлены в PayPal — остановить авто-оспаривание нельзя.";
    case "state_conflict":
      return "Конфликт версии — данные изменились. Обнови карточку и повтори.";
    case "invalid_transition":
      return "Это действие недоступно для текущего статуса.";
    case "kyc_required":
      return "Креатора нельзя активировать: нет отметки KYC. Нажми «KYC подтверждён» в карточке и повтори.";
    case "mail_not_configured":
      return "Почта сайта не настроена (USER_EMAIL_SMTP_ENABLED / SMTP). Напоминание отправить нельзя.";
    case "mail_send_failed":
      return "Не удалось отправить письмо-напоминание. Проверь SMTP и повтори.";
    case "token_expired":
      return "Срок действия кнопки истёк. Запроси актуальный список заново.";
    case "bad_request":
      return "Некорректные параметры действия.";
    default:
      return "Сайт сейчас недоступен. Повтори позже.";
  }
}
