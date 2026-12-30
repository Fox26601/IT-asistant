import { config } from "../config/env.js";
import { OwnerApiError, type OwnerApiDeps, ownerApiErrorText } from "./ownerApi.js";
import { redactSecrets } from "../shared/security/redact.js";
import { P0_REASON_REQUIRED } from "./escalationDismissReasons.js";

export { OwnerApiError, ownerApiErrorText };

const OWNER_API_TIMEOUT_MS = 8000;

/** Money/legal heuristic aligned with HF aiowner engine (untrusted client text). */
const MONEY_KEYWORDS = [
  "refund",
  "chargeback",
  "dispute",
  "return",
  "returned",
  "money back",
  "сумм",
  "возврат",
  "деньги назад",
  "спор",
  "charge back",
  "legal",
  "юрист",
  "жалоб",
  "lawsuit",
];

export type AiEscalation = {
  id: string;
  status: string;
  question: string;
  topic: string;
  context_excerpt: string;
  proposed_answer: string;
  answer_text: string;
  priority: number;
  occurrences: number;
  last_seen_at: string;
  human_active: boolean;
  kind: string;
  snooze_until: string | null;
  muted_until: string | null;
  awaiting_redraft: boolean;
  resolved_reason: string;
  /** TODO(HF): assistant not yet in list/detail DTO (PR #111). */
  assistant?: string;
  /** TODO(HF): order/dispute context card fields not yet in detail DTO. */
  order_kind?: string;
  order_id?: string;
  order_ref?: string;
  payment_status?: string;
  amount_minor?: number;
  currency?: string;
  customer_masked?: string;
  creator_slug?: string;
  dispute_id?: string;
  dispute_state?: string;
  support_thread_id?: string;
  session_id?: string;
  related_escalation_ids?: string[];
  version?: number;
  resolved_at?: string | null;
  resolved_by_email?: string | null;
  /**
   * HornyFans owner detail fields from GET /api/owner/ai/escalations/{id}.
   * Mapping lives in escalationFullText.ts. Canonical names: visitor_request, model_reply.
   * The list endpoint stays short and does not include these fields.
   * Empty model_reply means the reply was never stored.
   */
  visitor_request?: string;
  model_reply?: string;
  context_messages?: unknown;
  /** Detail-only HornyFans fields: whether dismiss needs a fixed P0 reason. */
  is_p0?: boolean;
  p0_dismiss_reasons?: string[];
};

export type AiRuleMatch = {
  money_like?: boolean;
  keywords_any?: string[];
  intent_any?: string[];
};

export type AiRuleActions = {
  auto_approve?: boolean;
  force_human?: boolean;
};

export type AiRuleSnapshot = {
  name: string;
  priority: number;
  stop_processing: boolean;
  enabled: boolean;
  dry_run: boolean;
  match: AiRuleMatch;
  actions: AiRuleActions;
  guidance_text?: string;
  tags?: string[];
};

export type AiRoutingRule = {
  rule_id: string;
  assistant: string;
  name: string;
  priority: number;
  stop_processing: boolean;
  enabled: boolean;
  dry_run: boolean;
  match_json: unknown;
  actions_json: unknown;
  guidance_text: string;
  tags: string[];
  version: number;
  created_at: string;
  updated_at?: string;
};

export type AiRuleVersion = {
  version: number;
  snapshot_json: unknown;
  content_hash: string;
  actor_telegram_user_id: string;
  message: string;
  created_at: string;
};

export type AiGlobalSettings = {
  ai_auto_approve_safe?: boolean;
  ai_rules_engine_enabled?: boolean;
  owner_ai_escalation_write_enabled?: boolean;
  /** UX keys may appear in raw settings map before HF normalizes them. */
  [key: string]: unknown;
};

export type AiAuditEntry = {
  happened_at: string;
  actor_telegram_user_id: string;
  action_name: string;
  target_type: string;
  target_id: string;
  kind: string;
  content_hash: string;
  request_id: string;
  payload: unknown;
};

export type AiRuleHit = {
  rule_id: string;
  escalation_id: string | null;
  matched_at: string;
  context: unknown;
  would_actions: unknown;
  did_actions: unknown;
  created_by_telegram_user_id: string;
};

export type AiIssueResult = {
  ok: boolean;
  token: string;
  expires_at: string;
  preview?: Record<string, unknown>;
  requires_confirm: boolean;
  rules_imported?: number;
};

export type AiActionName =
  | "ai.escalation.approve"
  | "ai.escalation.approve_edit"
  | "ai.escalation.dismiss"
  | "ai.escalation.redraft"
  | "ai.escalation.snooze"
  | "ai.escalation.wake"
  | "ai.escalation.mute"
  | "ai.escalation.unmute"
  | "ai.escalation.handoff_human"
  | "ai.escalation.handoff_ai"
  | "ai.rule.publish"
  | "ai.rule.rollback"
  | "ai.rule.import";

export type AiOwnerApiDeps = OwnerApiDeps & {
  /** When set, also sent as X-Owner-Assistant-Secret (HF PR #111 gate). */
  assistantSecret?: string;
};

function authHeaders(telegramId: string, deps: AiOwnerApiDeps = {}): Record<string, string> {
  const secret = deps.secret ?? config.ownerApiSecret;
  const assistantSecret = deps.assistantSecret ?? secret;
  return {
    // Existing owner API contour
    "X-Owner-Api-Secret": secret,
    "X-Owner-Telegram-Id": telegramId,
    // HF PR #111 ownerAssistantGate (same value until HF unifies secrets)
    "X-Owner-Assistant-Secret": assistantSecret,
    "X-Telegram-User-Id": telegramId,
    Accept: "application/json",
  };
}

async function mapHttpError(res: Response): Promise<OwnerApiError> {
  let code = "";
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown };
    if (typeof body?.error === "string") code = body.error.trim();
    // Execute wraps apply errors as { error: "action_failed", message }.
    if (code === "action_failed" && body.message === P0_REASON_REQUIRED) code = P0_REASON_REQUIRED;
  } catch {
    /* non-json */
  }
  if (res.status === 401 || res.status === 403) return new OwnerApiError("auth", res.status, code);
  if (res.status === 404) return new OwnerApiError("not_found", res.status, code);
  if (res.status === 409) {
    if (code === "already_consumed") return new OwnerApiError("already_consumed", res.status, code);
    return new OwnerApiError("state_conflict", res.status, code);
  }
  if (res.status === 410) return new OwnerApiError("token_expired", res.status, code);
  if (res.status === 400 || res.status === 422) return new OwnerApiError("bad_request", res.status, code);
  if (res.status === 429) return new OwnerApiError("rate_limited", res.status, code);
  if (res.status === 503) {
    if (code === "writes_disabled" || code === "write_disabled") {
      return new OwnerApiError("write_disabled", res.status, code);
    }
    return new OwnerApiError("disabled", res.status, code);
  }
  return new OwnerApiError("upstream", res.status, code);
}

export async function aiOwnerGet<T>(
  path: string,
  telegramId: string,
  query: Record<string, string | number | undefined> = {},
  deps: AiOwnerApiDeps = {}
): Promise<T> {
  const secret = deps.secret ?? config.ownerApiSecret;
  const base = (deps.baseUrl ?? config.siteBaseUrl).replace(/\/+$/, "");
  if (!secret || secret === "change-me" || !base) throw new OwnerApiError("not_configured");
  const url = new URL(`${base}${path}`);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(url, {
      method: "GET",
      redirect: "error",
      headers: authHeaders(telegramId, deps),
      signal: AbortSignal.timeout(deps.timeoutMs ?? OWNER_API_TIMEOUT_MS),
    });
  } catch (err) {
    console.warn("[aiOwnerApi] get failed", redactSecrets(err));
    throw new OwnerApiError("upstream");
  }
  if (!res.ok) throw await mapHttpError(res);
  try {
    return (await res.json()) as T;
  } catch {
    throw new OwnerApiError("upstream", res.status);
  }
}

export async function aiOwnerPost<T>(
  path: string,
  telegramId: string,
  body: Record<string, unknown>,
  opts: { idempotencyKey?: string } = {},
  deps: AiOwnerApiDeps = {}
): Promise<T> {
  const secret = deps.secret ?? config.ownerApiSecret;
  const base = (deps.baseUrl ?? config.siteBaseUrl).replace(/\/+$/, "");
  if (!secret || secret === "change-me" || !base) throw new OwnerApiError("not_configured");
  const headers: Record<string, string> = {
    ...authHeaders(telegramId, deps),
    "Content-Type": "application/json",
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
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
    console.warn("[aiOwnerApi] post failed", redactSecrets(err));
    throw new OwnerApiError("upstream");
  }
  if (!res.ok) throw await mapHttpError(res);
  try {
    return (await res.json()) as T;
  } catch {
    throw new OwnerApiError("upstream", res.status);
  }
}

function asEscalation(raw: Record<string, unknown>): AiEscalation {
  const id = String(raw.id ?? raw.escalation_id ?? "").trim();
  return {
    id,
    status: String(raw.status ?? ""),
    question: String(raw.question ?? ""),
    topic: String(raw.topic ?? ""),
    context_excerpt: String(raw.context_excerpt ?? ""),
    proposed_answer: String(raw.proposed_answer ?? ""),
    answer_text: String(raw.answer_text ?? ""),
    priority: Number(raw.priority) || 1,
    occurrences: Number(raw.occurrences) || 1,
    last_seen_at: String(raw.last_seen_at ?? ""),
    human_active: Boolean(raw.human_active),
    kind: String(raw.kind ?? "normal"),
    snooze_until: raw.snooze_until == null ? null : String(raw.snooze_until),
    muted_until: raw.muted_until == null ? null : String(raw.muted_until),
    awaiting_redraft: Boolean(raw.awaiting_redraft),
    resolved_reason: String(raw.resolved_reason ?? ""),
    assistant: typeof raw.assistant === "string" ? raw.assistant : undefined,
    order_kind: typeof raw.order_kind === "string" ? raw.order_kind : undefined,
    order_id: typeof raw.order_id === "string" ? raw.order_id : undefined,
    order_ref: typeof raw.order_ref === "string" ? raw.order_ref : undefined,
    payment_status: typeof raw.payment_status === "string" ? raw.payment_status : undefined,
    amount_minor: typeof raw.amount_minor === "number" ? raw.amount_minor : undefined,
    currency: typeof raw.currency === "string" ? raw.currency : undefined,
    customer_masked: typeof raw.customer_masked === "string" ? raw.customer_masked : undefined,
    creator_slug: typeof raw.creator_slug === "string" ? raw.creator_slug : undefined,
    dispute_id: typeof raw.dispute_id === "string" ? raw.dispute_id : undefined,
    dispute_state: typeof raw.dispute_state === "string" ? raw.dispute_state : undefined,
    support_thread_id: typeof raw.support_thread_id === "string" ? raw.support_thread_id : undefined,
    session_id: typeof raw.session_id === "string" ? raw.session_id : undefined,
    related_escalation_ids: Array.isArray(raw.related_escalation_ids)
      ? raw.related_escalation_ids.map(String)
      : undefined,
    version: typeof raw.version === "number" ? raw.version : undefined,
    resolved_at: raw.resolved_at == null ? null : String(raw.resolved_at),
    resolved_by_email:
      raw.resolved_by_email == null ? null : String(raw.resolved_by_email),
    visitor_request:
      typeof raw.visitor_request === "string"
        ? raw.visitor_request
        : firstRawString(raw, ["request_text", "full_request"]),
    model_reply:
      typeof raw.model_reply === "string"
        ? raw.model_reply
        : firstRawString(raw, ["full_reply", "reply_text"]),
    context_messages: raw.context_messages,
    is_p0: typeof raw.is_p0 === "boolean" ? raw.is_p0 : undefined,
    p0_dismiss_reasons: Array.isArray(raw.p0_dismiss_reasons)
      ? raw.p0_dismiss_reasons.filter((r): r is string => typeof r === "string" && r.trim() !== "")
      : undefined,
  };
}

function firstRawString(raw: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

export async function fetchAiEscalations(
  telegramId: string,
  q: { status?: string; sort?: string; limit?: number; cursor?: string } = {},
  deps?: AiOwnerApiDeps
): Promise<{ items: AiEscalation[]; generatedAt: string }> {
  // TODO(HF): status/sort/cursor query params not wired in PR #111 list (open-only).
  const body = await aiOwnerGet<{
    escalations?: Record<string, unknown>[];
    generatedAt?: string;
  }>("/api/owner/ai/escalations", telegramId, { limit: q.limit ?? 40 }, deps);
  const items = Array.isArray(body.escalations) ? body.escalations.map(asEscalation) : [];
  return { items, generatedAt: body.generatedAt ?? "" };
}

export async function fetchAiEscalationDetail(
  telegramId: string,
  id: string,
  deps?: AiOwnerApiDeps
): Promise<AiEscalation> {
  const body = await aiOwnerGet<{ escalation?: Record<string, unknown> }>(
    `/api/owner/ai/escalations/${encodeURIComponent(id)}`,
    telegramId,
    {},
    deps
  );
  if (!body.escalation) throw new OwnerApiError("not_found", 404);
  return asEscalation(body.escalation);
}

export async function fetchAiRules(
  telegramId: string,
  assistant = "all",
  deps?: AiOwnerApiDeps
): Promise<AiRoutingRule[]> {
  const body = await aiOwnerGet<{ rules?: AiRoutingRule[] }>(
    "/api/owner/ai/rules",
    telegramId,
    { assistant },
    deps
  );
  return Array.isArray(body.rules) ? body.rules : [];
}

export async function fetchAiRuleDetail(
  telegramId: string,
  ruleId: string,
  deps?: AiOwnerApiDeps
): Promise<AiRoutingRule> {
  const body = await aiOwnerGet<{ rule?: AiRoutingRule & { ID?: string; id?: string } }>(
    `/api/owner/ai/rules/${encodeURIComponent(ruleId)}`,
    telegramId,
    {},
    deps
  );
  const r = body.rule as Record<string, unknown> | undefined;
  if (!r) throw new OwnerApiError("not_found", 404);
  return {
    rule_id: String(r.rule_id ?? r.ID ?? r.id ?? ruleId),
    assistant: String(r.assistant ?? r.Assistant ?? "all"),
    name: String(r.name ?? r.Name ?? ""),
    priority: Number(r.priority ?? r.Priority) || 0,
    stop_processing: Boolean(r.stop_processing ?? r.Stop),
    enabled: Boolean(r.enabled ?? r.Enabled ?? true),
    dry_run: Boolean(r.dry_run ?? r.DryRun ?? true),
    match_json: r.match_json ?? r.MatchJSON ?? {},
    actions_json: r.actions_json ?? r.ActionsJSON ?? {},
    guidance_text: String(r.guidance_text ?? r.GuidanceText ?? ""),
    tags: Array.isArray(r.tags ?? r.Tags)
      ? ((r.tags ?? r.Tags) as unknown[]).map(String)
      : [],
    version: Number(r.version ?? r.Version) || 0,
    created_at: String(r.created_at ?? r.CreatedAt ?? ""),
    updated_at: r.updated_at || r.UpdatedAt ? String(r.updated_at ?? r.UpdatedAt) : undefined,
  };
}

export async function fetchAiRuleVersions(
  telegramId: string,
  ruleId: string,
  deps?: AiOwnerApiDeps
): Promise<AiRuleVersion[]> {
  const body = await aiOwnerGet<{ versions?: AiRuleVersion[] }>(
    `/api/owner/ai/rules/${encodeURIComponent(ruleId)}/versions`,
    telegramId,
    {},
    deps
  );
  return Array.isArray(body.versions) ? body.versions : [];
}

export async function createAiRuleDraft(
  telegramId: string,
  assistant: string,
  snapshot: AiRuleSnapshot,
  deps?: AiOwnerApiDeps
): Promise<string> {
  const body = await aiOwnerPost<{ rule_id?: string }>(
    "/api/owner/ai/rules/draft/create",
    telegramId,
    { assistant, snapshot },
    {},
    deps
  );
  if (!body.rule_id) throw new OwnerApiError("upstream");
  return body.rule_id;
}

export async function updateAiRuleDraft(
  telegramId: string,
  ruleId: string,
  snapshot: AiRuleSnapshot,
  deps?: AiOwnerApiDeps
): Promise<void> {
  await aiOwnerPost(
    `/api/owner/ai/rules/${encodeURIComponent(ruleId)}/draft/update`,
    telegramId,
    { snapshot },
    {},
    deps
  );
}

export async function testAiRule(
  telegramId: string,
  snapshot: AiRuleSnapshot,
  context: {
    assistant: string;
    question: string;
    topic?: string;
    context_excerpt?: string;
    proposed_answer?: string;
  },
  deps?: AiOwnerApiDeps
): Promise<{
  result: Record<string, unknown>;
  conflicts: Array<{ code?: string; message?: string }>;
  publish_blocked: boolean;
}> {
  const body = await aiOwnerPost<{
    result?: Record<string, unknown>;
    conflicts?: Array<{ code?: string; message?: string }>;
    publish_blocked?: boolean;
  }>(
    "/api/owner/ai/rules/test",
    telegramId,
    { snapshot, context },
    {},
    deps
  );
  return {
    result: body.result ?? {},
    conflicts: Array.isArray(body.conflicts) ? body.conflicts : [],
    publish_blocked: Boolean(body.publish_blocked),
  };
}

export async function fetchAiSettings(
  telegramId: string,
  deps?: AiOwnerApiDeps
): Promise<{ global: AiGlobalSettings; settings: Record<string, unknown> }> {
  const body = await aiOwnerGet<{
    global?: AiGlobalSettings;
    settings?: Record<string, unknown>;
  }>("/api/owner/ai/settings", telegramId, {}, deps);
  return {
    global: body.global ?? {},
    settings: body.settings ?? {},
  };
}

export async function fetchAiAudit(
  telegramId: string,
  q: { escalation_id?: string; rule_id?: string; limit?: number } = {},
  deps?: AiOwnerApiDeps
): Promise<{ audit: AiAuditEntry[]; rule_hits: AiRuleHit[] }> {
  const body = await aiOwnerGet<{ audit?: AiAuditEntry[]; rule_hits?: AiRuleHit[] }>(
    "/api/owner/ai/audit",
    telegramId,
    q,
    deps
  );
  return {
    audit: Array.isArray(body.audit) ? body.audit : [],
    rule_hits: Array.isArray(body.rule_hits) ? body.rule_hits : [],
  };
}

export async function exportAiRules(
  telegramId: string,
  assistant = "all",
  deps?: AiOwnerApiDeps
): Promise<{ schema_version: number; exported_at: string; rules: unknown[] }> {
  const body = await aiOwnerGet<{
    schema_version?: number;
    exported_at?: string;
    rules?: unknown[];
  }>("/api/owner/ai/rules/export", telegramId, { assistant }, deps);
  return {
    schema_version: Number(body.schema_version) || 1,
    exported_at: body.exported_at ?? "",
    rules: Array.isArray(body.rules) ? body.rules : [],
  };
}

export async function importAiRulesIssue(
  telegramId: string,
  bundle: { schema_version: number; rules: unknown[] },
  deps?: AiOwnerApiDeps
): Promise<AiIssueResult> {
  return aiOwnerPost<AiIssueResult>(
    "/api/owner/ai/rules/import",
    telegramId,
    bundle,
    {},
    deps
  );
}

/** Issue an AI owner action token (HF PR #111: action_name + payload). */
export async function issueAiAction(
  telegramId: string,
  actionName: AiActionName,
  payload: Record<string, unknown>,
  opts: { requestId?: string } = {},
  deps?: AiOwnerApiDeps
): Promise<AiIssueResult> {
  return aiOwnerPost<AiIssueResult>(
    "/api/owner/actions/issue",
    telegramId,
    {
      action_name: actionName,
      payload,
      ...(opts.requestId ? { request_id: opts.requestId } : {}),
    },
    {},
    deps
  );
}

export async function confirmAiAction(
  telegramId: string,
  token: string,
  deps?: AiOwnerApiDeps
): Promise<{ ok: boolean; already_confirmed?: boolean }> {
  // HF PR #111 uses /confirm (existing owner contour uses /step).
  return aiOwnerPost("/api/owner/actions/confirm", telegramId, { token }, {}, deps);
}

export async function executeAiAction(
  telegramId: string,
  token: string,
  idempotencyKey?: string,
  deps?: AiOwnerApiDeps
): Promise<{ ok: boolean }> {
  return aiOwnerPost(
    "/api/owner/actions/execute",
    telegramId,
    { token },
    { idempotencyKey },
    deps
  );
}

/** Issue → confirm (if needed) → execute. */
export async function runAiAction(
  telegramId: string,
  actionName: AiActionName,
  payload: Record<string, unknown>,
  opts: { requestId?: string; forceConfirm?: boolean } = {},
  deps?: AiOwnerApiDeps
): Promise<void> {
  const issued = await issueAiAction(telegramId, actionName, payload, opts, deps);
  if (issued.requires_confirm || opts.forceConfirm) {
    await confirmAiAction(telegramId, issued.token, deps);
  }
  await executeAiAction(telegramId, issued.token, opts.requestId, deps);
}

export function isMoneyOrLegalTopic(esc: Pick<AiEscalation, "question" | "topic" | "context_excerpt" | "proposed_answer" | "priority" | "dispute_id">): boolean {
  if (esc.priority === 0 || esc.dispute_id) return true;
  const all = `${esc.question} ${esc.topic} ${esc.context_excerpt} ${esc.proposed_answer}`.toLowerCase();
  return MONEY_KEYWORDS.some((kw) => all.includes(kw));
}

export function escShortId(id: string): string {
  const clean = id.replace(/[^A-Za-z0-9_-]/g, "");
  return clean.length > 6 ? `ESC-${clean.slice(-6)}` : `ESC-${clean || "?"}`;
}

export function ruleShortId(id: string): string {
  const clean = id.replace(/[^A-Za-z0-9_-]/g, "");
  return clean.length > 4 ? `RULE-${clean.slice(-4)}` : `RULE-${clean || "?"}`;
}

export function parseRuleMatch(raw: unknown): AiRuleMatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  return {
    ...(typeof o.money_like === "boolean" ? { money_like: o.money_like } : {}),
    ...(Array.isArray(o.keywords_any) ? { keywords_any: o.keywords_any.map(String) } : {}),
    ...(Array.isArray(o.intent_any) ? { intent_any: o.intent_any.map(String) } : {}),
  };
}

export function parseRuleActions(raw: unknown): AiRuleActions {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  return {
    ...(o.auto_approve ? { auto_approve: true } : {}),
    ...(o.force_human ? { force_human: true } : {}),
  };
}

export function snapshotFromRule(rule: AiRoutingRule): AiRuleSnapshot {
  return {
    name: rule.name,
    priority: rule.priority,
    stop_processing: rule.stop_processing,
    enabled: rule.enabled,
    dry_run: rule.dry_run,
    match: parseRuleMatch(rule.match_json),
    actions: parseRuleActions(rule.actions_json),
    guidance_text: rule.guidance_text,
    tags: rule.tags,
  };
}
