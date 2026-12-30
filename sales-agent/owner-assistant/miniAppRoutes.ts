import type { Context, Hono } from "hono";
import { config, parseOwnerUserIds } from "../config/env.js";
import { checkOwnerRateLimit } from "../shared/db/pg.js";
import { clientKey, rateLimit } from "../shared/security/rateLimit.js";
import { redactSecrets } from "../shared/security/redact.js";
import { verifyTelegramInitData } from "./miniAppAuth.js";
import { renderOwnerMiniAppHtml } from "./miniAppHtml.js";
import {
  OwnerApiError,
  creatorDetailFromListItem,
  executeOwnerAction,
  fetchCreatorDetail,
  fetchDigest,
  fetchHealth,
  fetchModerationQueue,
  fetchOrderDetail,
  fetchOrders,
  fetchOwnerDispute,
  fetchOwnerIntake,
  fetchPendingCreators,
  fetchStuck,
  fetchSupportSummary,
  fetchSupportThread,
  issueOwnerAction,
  ownerApiErrorText,
  probeSiteReady,
  stepOwnerAction,
  uploadCreatorMedia,
  validateCreatorMediaUrl,
  type CreatorCabinetDetail,
  type CreatorList,
  type CreatorMediaUploadKind,
  type CreatorMediaUploadResult,
  type ExecuteActionResult,
  type IntakePauseStatus,
  type IssueActionInput,
  type IssueActionResult,
  type ModerationQueue,
  type OwnerDigest,
  type OwnerDisputeStatus,
  type OwnerHealth,
  type OwnerOrderDetail,
  type OwnerOrderItem,
  type OwnerStuckReport,
  type StepActionResult,
  type SupportSummary,
  type SupportThreadDetail,
} from "./ownerApi.js";
import {
  createAiRuleDraft,
  fetchAiAudit,
  fetchAiEscalationDetail,
  fetchAiEscalations,
  fetchAiRuleDetail,
  fetchAiRules,
  runAiAction,
  updateAiRuleDraft,
  type AiEscalation,
  type AiRoutingRule,
  type AiRuleSnapshot,
} from "./aiOwnerApi.js";
import { filterEscalations } from "./escalationCards.js";
import { presentMiniAppEscalation } from "./escalationFullText.js";
import {
  AI_ESC_ACTIONS,
  AI_RULE_ACTIONS,
  isEscalationId,
  runMiniAppEscalationAction,
  runMiniAppRuleAction,
  type AiEscMiniAction,
  type AiRuleMiniAction,
} from "./miniAppAiActions.js";
import {
  MEDIA_HANDOFF_CB,
  clearMediaHandoff,
  getMediaHandoff,
  mediaHandoffKindLabel,
  startMediaHandoff,
  type MediaHandoffKind,
} from "./mediaHandoff.js";

const CREATOR_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const ALLOWED_MINIAPP_ACTIONS: ReadonlySet<string> = new Set([
  "intake.set_pause",
  "report.dismiss",
  "report.resolve",
  "report.takedown",
  "creator.approve",
  "creator.disable",
  "creator.kyc_verify",
  "creator.kyc_remind",
  "creator.kyc_review",
  "creator.reject",
  "creator.profile.patch",
  "creator.profile.set_sort_order",
  "creator.webcam.set_enabled",
  "creator.webcam.set_base_price",
  "creator.webcam.save_menu",
  "creator.booking.save_personal_menu",
  "creator.live.save_tip_menu",
  "creator.customs.save_personal",
  "creator.customs.save_group_optin",
  "creator.customs.save_group_packages",
  "creator.profile.set_slug",
  "creator.card.set_enabled",
  "creator.payout.set_wallet",
  "creator.live.save_admission",
  "creator.media.set_avatar",
  "creator.media.clear_avatar",
  "creator.media.set_banner",
  "creator.media.clear_banner",
  "creator.media.set_card_pool",
  "dispute.stop_auto",
  "support.reply_chat",
]);

export type MiniAppDeps = {
  botToken: string;
  ownerAllowlist: readonly string[];
  assistantEnabled: boolean;
  mailEnabled: boolean;
  nowSec?: () => number;
  checkOwnerLimit?: (ownerId: string) => Promise<boolean>;
  digest(ownerId: string, period: "daily" | "weekly"): Promise<OwnerDigest>;
  health(ownerId: string): Promise<OwnerHealth>;
  siteReady(): Promise<boolean>;
  intake(ownerId: string): Promise<IntakePauseStatus>;
  orders(ownerId: string, q: { kind?: string; status?: string; limit?: number }): Promise<OwnerOrderItem[]>;
  orderDetail(ownerId: string, kind: string, id: string): Promise<OwnerOrderDetail>;
  stuck(ownerId: string, limit: number): Promise<OwnerStuckReport>;
  moderation(ownerId: string, limit: number): Promise<ModerationQueue>;
  creators(ownerId: string, state: "pending" | "enabled", limit: number): Promise<CreatorList>;
  creatorDetail(ownerId: string, creatorId: string): Promise<CreatorCabinetDetail>;
  creatorDetailEnabled: boolean;
  siteBaseUrl: string;
  supportSummary(ownerId: string): Promise<SupportSummary>;
  supportThread(ownerId: string, threadId: string): Promise<SupportThreadDetail>;
  dispute(ownerId: string, id: string): Promise<OwnerDisputeStatus>;
  aiEscalations(
    ownerId: string,
    limit?: number
  ): Promise<{ items: AiEscalation[]; generatedAt: string }>;
  aiEscalationDetail(ownerId: string, id: string): Promise<AiEscalation>;
  aiRules(ownerId: string, assistant?: string): Promise<AiRoutingRule[]>;
  aiRuleDetail(ownerId: string, ruleId: string): Promise<AiRoutingRule>;
  aiCreateDraft(ownerId: string, assistant: string, snap: AiRuleSnapshot): Promise<string>;
  aiUpdateDraft(ownerId: string, ruleId: string, snap: AiRuleSnapshot): Promise<void>;
  aiAudit(
    ownerId: string,
    q: { escalation_id?: string; rule_id?: string; limit?: number }
  ): Promise<{ audit: import("./aiOwnerApi.js").AiAuditEntry[]; rule_hits: unknown[] }>;
  aiRunAction: typeof runAiAction;
  issue(ownerId: string, input: IssueActionInput): Promise<IssueActionResult>;
  step(ownerId: string, token: string, idemKey?: string): Promise<StepActionResult>;
  execute(ownerId: string, token: string, idemKey?: string): Promise<ExecuteActionResult>;
  fetchMedia?(url: string): Promise<Response>;
  uploadMedia?(
    ownerId: string,
    creatorId: string,
    input: {
      kind: CreatorMediaUploadKind;
      bytes: Uint8Array | Buffer;
      filename?: string;
      contentType?: string;
    }
  ): Promise<CreatorMediaUploadResult>;
};

export function defaultMiniAppDeps(): MiniAppDeps {
  return {
    botToken: config.telegramToken,
    ownerAllowlist: parseOwnerUserIds(config.ownerUserIds.join(","), config.ownerUserId),
    assistantEnabled: config.ownerAssistantEnabled,
    mailEnabled: config.ownerMailEnabled,
    checkOwnerLimit: config.databaseUrl
      ? (ownerId) => checkOwnerRateLimit(`tg_webapp:${ownerId}`, 120, 60)
      : undefined,
    digest: (id, period) => fetchDigest(id, period),
    health: (id) => fetchHealth(id),
    siteReady: () => probeSiteReady(),
    intake: (id) => fetchOwnerIntake(id),
    orders: (id, q) => fetchOrders(id, q),
    orderDetail: (id, kind, orderId) => fetchOrderDetail(id, kind, orderId),
    stuck: (id, limit) => fetchStuck(id, limit),
    moderation: (id, limit) => fetchModerationQueue(id, limit),
    creators: (id, state, limit) => fetchPendingCreators(id, state, limit),
    creatorDetail: (id, creatorId) => fetchCreatorDetail(id, creatorId),
    creatorDetailEnabled: config.ownerCreatorDetailEnabled,
    siteBaseUrl: config.siteBaseUrl,
    supportSummary: (id) => fetchSupportSummary(id),
    supportThread: (id, threadId) => fetchSupportThread(id, threadId),
    dispute: (id, disputeId) => fetchOwnerDispute(id, disputeId),
    aiEscalations: (id, limit) => fetchAiEscalations(id, { limit: limit ?? 40 }),
    aiEscalationDetail: (id, escId) => fetchAiEscalationDetail(id, escId),
    aiRules: (id, asst) => fetchAiRules(id, asst ?? "all"),
    aiRuleDetail: (id, ruleId) => fetchAiRuleDetail(id, ruleId),
    aiCreateDraft: (id, asst, snap) => createAiRuleDraft(id, asst, snap),
    aiUpdateDraft: (id, ruleId, snap) => updateAiRuleDraft(id, ruleId, snap),
    aiAudit: (id, q) => fetchAiAudit(id, q),
    aiRunAction: (ownerId, action, payload, opts) => runAiAction(ownerId, action, payload, opts),
    issue: (id, input) => issueOwnerAction(id, input),
    step: (id, token, idem) => stepOwnerAction(id, token, idem),
    execute: (id, token, idem) => executeOwnerAction(id, token, idem),
    uploadMedia: (ownerId, creatorId, input) => uploadCreatorMedia(ownerId, creatorId, input),
  };
}

/** HF list exposes actions_enabled (OWNER_WRITE); older detail DTOs omitted it. */
async function withActionsEnabledFallback(
  deps: MiniAppDeps,
  ownerId: string,
  detail: CreatorCabinetDetail
): Promise<CreatorCabinetDetail> {
  if (detail.actions_enabled) return detail;
  try {
    const enabled = await deps.creators(ownerId, "enabled", 1);
    if (enabled.actions_enabled) return { ...detail, actions_enabled: true };
    const pending = await deps.creators(ownerId, "pending", 1);
    if (pending.actions_enabled) return { ...detail, actions_enabled: true };
  } catch {
    /* keep detail as-is */
  }
  return detail;
}

async function resolveCreatorDetail(
  deps: MiniAppDeps,
  ownerId: string,
  creatorId: string
): Promise<CreatorCabinetDetail> {
  if (deps.creatorDetailEnabled) {
    try {
      const detail = await deps.creatorDetail(ownerId, creatorId);
      return await withActionsEnabledFallback(deps, ownerId, detail);
    } catch (err) {
      const kind = err instanceof OwnerApiError ? err.kind : "";
      if (
        kind !== "not_found" &&
        kind !== "disabled" &&
        kind !== "upstream" &&
        kind !== "not_configured"
      ) {
        throw err;
      }
      /* HF detail not live yet — use pending list fields for Обзор. */
    }
  }
  for (const state of ["pending", "enabled"] as const) {
    const list = await deps.creators(ownerId, state, 50);
    const hit = list.items.find((it) => it.id === creatorId);
    if (hit) return creatorDetailFromListItem(hit, list.actions_enabled);
  }
  throw new OwnerApiError("not_found", 404);
}

function siteMediaCspSrc(siteBaseUrl: string): string {
  try {
    const origin = new URL(siteBaseUrl).origin;
    return origin && origin !== "null" ? ` ${origin}` : "";
  } catch {
    return "";
  }
}

function mapApiError(c: Context, err: unknown) {
  if (err instanceof OwnerApiError) {
    const status =
      err.kind === "not_found"
        ? 404
        : err.kind === "rate_limited"
          ? 429
          : err.kind === "auth"
            ? 403
            : err.kind === "write_disabled" ||
                err.kind === "disabled" ||
                err.kind === "not_configured" ||
                err.kind === "mail_not_configured"
              ? 503
              : err.kind === "bad_request"
                ? 400
                : err.kind === "kyc_required" ||
                    err.kind === "state_conflict" ||
                    err.kind === "already_consumed" ||
                    err.kind === "already_submitted" ||
                    err.kind === "invalid_transition"
                  ? 409
                  : err.kind === "mail_send_failed"
                    ? 502
                    : 502;
    return c.json({ ok: false, error: err.kind, message: ownerApiErrorText(err) }, status as 400);
  }
  console.warn("[miniApp]", redactSecrets(err));
  return c.json({ ok: false, error: "upstream", message: ownerApiErrorText(err) }, 502);
}

export function mountMiniAppRoutes(app: Hono, overrides: Partial<MiniAppDeps> = {}): void {
  const getDeps = (): MiniAppDeps => ({ ...defaultMiniAppDeps(), ...overrides });

  app.get("/owner-app", (c) => {
    const deps = getDeps();
    const mediaSrc = siteMediaCspSrc(deps.siteBaseUrl);
    c.header("Cache-Control", "no-store");
    c.header(
      "Content-Security-Policy",
      `default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; script-src 'unsafe-inline' https://telegram.org; style-src 'unsafe-inline'; img-src 'self' data: blob:${mediaSrc}; connect-src 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org`
    );
    return c.html(renderOwnerMiniAppHtml());
  });

  async function requireMiniAppOwner(c: Context) {
    const rl = rateLimit(clientKey(c, "webapp-api"), { limit: 120, windowMs: 60_000 });
    if (!rl.allowed) {
      return { ok: false as const, res: c.json({ ok: false, error: "rate_limited" }, 429) };
    }
    const deps = getDeps();
    const initData = c.req.header("x-telegram-init-data");
    const verified = verifyTelegramInitData(initData, {
      botToken: deps.botToken,
      ownerAllowlist: deps.ownerAllowlist,
      nowSec: deps.nowSec ? deps.nowSec() : undefined,
    });
    if (!verified.ok) {
      return {
        ok: false as const,
        res: c.json({ ok: false, error: verified.error }, verified.status as 401),
      };
    }
    if (deps.checkOwnerLimit) {
      try {
        if (!(await deps.checkOwnerLimit(verified.ownerId))) {
          return { ok: false as const, res: c.json({ ok: false, error: "rate_limited" }, 429) };
        }
      } catch {
        /* fail open on transient pg hiccup after HMAC auth */
      }
    }
    return { ok: true as const, ownerId: verified.ownerId, user: verified.user, deps };
  }

  app.get("/webapp/api/bootstrap", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      const [digest_daily, health, site_ready, intake, stuck, support] = await Promise.all([
        auth.deps.digest(auth.ownerId, "daily"),
        auth.deps.health(auth.ownerId),
        auth.deps.siteReady(),
        auth.deps.intake(auth.ownerId),
        auth.deps.stuck(auth.ownerId, 20),
        auth.deps.supportSummary(auth.ownerId),
      ]);
      return c.json({
        ok: true,
        owner: auth.user,
        flags: {
          assistant_enabled: auth.deps.assistantEnabled,
          mail_enabled: auth.deps.mailEnabled,
          creator_detail_enabled: auth.deps.creatorDetailEnabled,
        },
        site_base: auth.deps.siteBaseUrl,
        digest_daily,
        health,
        site_ready,
        intake,
        stuck,
        support,
      });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/digest", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const period = c.req.query("period") === "weekly" ? "weekly" : "daily";
    try {
      return c.json({ ok: true, digest: await auth.deps.digest(auth.ownerId, period) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/orders", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const kind = c.req.query("kind");
    const status = c.req.query("status");
    const limitRaw = Number(c.req.query("limit") ?? "30");
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.trunc(limitRaw))) : 30;
    if (kind && !["payment", "booking", "customs", "physical"].includes(kind)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный тип заказа." }, 400);
    }
    if (status && !["open", "paid", "pending", "failed"].includes(status)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный статус заказа." }, 400);
    }
    try {
      const items = await auth.deps.orders(auth.ownerId, {
        ...(kind ? { kind } : {}),
        ...(status ? { status } : {}),
        limit,
      });
      return c.json({ ok: true, items });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/orders/:kind/:id", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const kind = c.req.param("kind");
    const id = c.req.param("id");
    if (!["payment", "booking", "customs", "physical"].includes(kind) || !/^[A-Za-z0-9_-]{4,48}$/.test(id)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный заказ." }, 400);
    }
    try {
      const order = await auth.deps.orderDetail(auth.ownerId, kind, id);
      return c.json({ ok: true, order });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/stuck", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      return c.json({ ok: true, stuck: await auth.deps.stuck(auth.ownerId, 30) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/moderation", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      return c.json({ ok: true, queue: await auth.deps.moderation(auth.ownerId, 20) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/creators", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const state = c.req.query("state") === "enabled" ? "enabled" : "pending";
    try {
      return c.json({ ok: true, creators: await auth.deps.creators(auth.ownerId, state, 20) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/creators/:id", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const creatorId = c.req.param("id");
    if (!CREATOR_ID_RE.test(creatorId)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный креатор." }, 400);
    }
    try {
      const creator = await resolveCreatorDetail(auth.deps, auth.ownerId, creatorId);
      return c.json({ ok: true, creator });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/creators/:id/media/:kind", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const creatorId = c.req.param("id");
    const kind = c.req.param("kind");
    const poolIdx = Number(c.req.query("i"));
    const kindOk =
      kind === "avatar" ||
      kind === "banner" ||
      (kind === "pool" && Number.isInteger(poolIdx) && poolIdx >= 0 && poolIdx < 5);
    if (!CREATOR_ID_RE.test(creatorId) || !kindOk) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный медиа-запрос." }, 400);
    }
    try {
      const creator = await resolveCreatorDetail(auth.deps, auth.ownerId, creatorId);
      let rawUrl: string | undefined;
      if (kind === "avatar") rawUrl = creator.avatar_url;
      else if (kind === "banner") rawUrl = creator.banner_url;
      else rawUrl = creator.card_images?.[poolIdx]?.url;
      const checked = validateCreatorMediaUrl(rawUrl, auth.deps.siteBaseUrl);
      if (!checked.ok) {
        return c.json({ ok: false, error: "not_found", message: "Превью недоступно." }, 404);
      }
      const fetchImpl = auth.deps.fetchMedia ?? fetch;
      const upstream = await fetchImpl(checked.url.toString());
      if (!upstream.ok) {
        return c.json({ ok: false, error: "upstream", message: "Не удалось загрузить превью." }, 502);
      }
      const contentType = upstream.headers.get("content-type") || "application/octet-stream";
      if (!/^image\//i.test(contentType)) {
        return c.json({ ok: false, error: "upstream", message: "Некорректный тип превью." }, 502);
      }
      const buf = await upstream.arrayBuffer();
      c.header("Cache-Control", "private, max-age=300");
      c.header("Content-Type", contentType);
      return c.body(buf);
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.post("/webapp/api/creators/:id/media/upload", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    if (!auth.deps.assistantEnabled) {
      return c.json(
        {
          ok: false,
          error: "assistant_disabled",
          message: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
        },
        403
      );
    }
    const creatorId = c.req.param("id");
    if (!CREATOR_ID_RE.test(creatorId)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный креатор." }, 400);
    }
    let form: Record<string, string | File>;
    try {
      form = (await c.req.parseBody({ all: true })) as Record<string, string | File>;
    } catch {
      return c.json({ ok: false, error: "bad_request", message: "Некорректная multipart-форма." }, 400);
    }
    const kindRaw = typeof form.kind === "string" ? form.kind.trim() : "";
    const kind: CreatorMediaUploadKind | null =
      kindRaw === "banner" || kindRaw === "avatar" || kindRaw === "card_pool" ? kindRaw : null;
    if (!kind) {
      return c.json(
        { ok: false, error: "bad_request", message: "Укажи kind: card_pool | banner | avatar." },
        400
      );
    }
    const file = form.file;
    if (!file || typeof file === "string" || typeof (file as File).arrayBuffer !== "function") {
      return c.json({ ok: false, error: "bad_request", message: "Нужен файл file (изображение)." }, 400);
    }
    const contentType = (file.type || "image/jpeg").trim() || "image/jpeg";
    if (!/^image\//i.test(contentType)) {
      return c.json({ ok: false, error: "bad_request", message: "Нужно изображение (image/*)." }, 400);
    }
    try {
      await resolveCreatorDetail(auth.deps, auth.ownerId, creatorId);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.byteLength) {
        return c.json({ ok: false, error: "bad_request", message: "Пустой файл." }, 400);
      }
      // Mini App → Vercel proxy body limit ~4.5 MiB; keep a hard 4 MiB gate with clear copy.
      const maxMiniAppUpload = 4 * 1024 * 1024;
      if (bytes.byteLength > maxMiniAppUpload) {
        return c.json(
          {
            ok: false,
            error: "bad_request",
            message:
              "Файл слишком большой для Mini App (макс 4 МБ). Сожми фото или используй «Из чата».",
          },
          400
        );
      }
      const upload =
        auth.deps.uploadMedia ??
        ((ownerId: string, id: string, input: Parameters<typeof uploadCreatorMedia>[2]) =>
          uploadCreatorMedia(ownerId, id, input));
      const uploaded = await upload(auth.ownerId, creatorId, {
        kind,
        bytes,
        filename: file.name || "photo.jpg",
        contentType,
      });
      return c.json({
        ok: true,
        storage_key: uploaded.storage_key,
        url: uploaded.url,
        kind,
      });
    } catch (err) {
      if (err instanceof OwnerApiError) {
        const status =
          err.kind === "not_found"
            ? 404
            : err.kind === "auth"
              ? 403
              : err.kind === "write_disabled" ||
                  err.kind === "disabled" ||
                  err.kind === "not_configured"
                ? 503
                : err.kind === "bad_request"
                  ? 400
                  : err.kind === "invalid_transition" || err.kind === "state_conflict"
                    ? 409
                    : 502;
        return c.json(
          {
            ok: false,
            error: err.kind,
            code: err.code || err.kind,
            message: ownerApiErrorText(err),
          },
          status as 400
        );
      }
      return mapApiError(c, err);
    }
  });

  app.post("/webapp/api/creators/:id/media/handoff", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    if (!auth.deps.assistantEnabled) {
      return c.json(
        {
          ok: false,
          error: "assistant_disabled",
          message: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
        },
        403
      );
    }
    const creatorId = c.req.param("id");
    if (!CREATOR_ID_RE.test(creatorId)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный креатор." }, 400);
    }
    let body: { kind?: string; expected_version?: number } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный JSON." }, 400);
    }
    const kindRaw = typeof body.kind === "string" ? body.kind.trim() : "";
    const kind: MediaHandoffKind | null =
      kindRaw === "banner" || kindRaw === "avatar" || kindRaw === "card_pool" ? kindRaw : null;
    if (!kind) {
      return c.json({ ok: false, error: "bad_request", message: "Укажи kind: card_pool | banner | avatar." }, 400);
    }
    try {
      const creator = await resolveCreatorDetail(auth.deps, auth.ownerId, creatorId);
      const session = startMediaHandoff({
        ownerId: auth.ownerId,
        creatorId: creator.id || creatorId,
        slug: creator.slug || "creator",
        kind,
        expectedVersion:
          typeof body.expected_version === "number"
            ? body.expected_version
            : Number(creator.version) || 0,
        adminPath: creator.admin_path,
      });
      const label = mediaHandoffKindLabel(kind);
      const text = [
        `🖼 Загрузка ${label} для @${session.slug}`,
        "Пришли одно фото в этот чат.",
        "Или открой админку для выбора из каталога.",
      ].join("\n");
      const keyboard: {
        inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>>;
      } = { inline_keyboard: [[{ text: "Отмена загрузки", callback_data: MEDIA_HANDOFF_CB.cancel }]] };
      if (creator.admin_path) {
        const base = (auth.deps.siteBaseUrl || "").replace(/\/+$/, "");
        const adminUrl = creator.admin_path.startsWith("http")
          ? creator.admin_path
          : base
            ? `${base}${creator.admin_path}`
            : "";
        if (adminUrl.startsWith("http")) {
          keyboard.inline_keyboard[0].unshift({ text: "🌐 В админке", url: adminUrl });
        }
      }
      try {
        await fetch(`https://api.telegram.org/bot${auth.deps.botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: auth.ownerId,
            text,
            reply_markup: keyboard,
          }),
          signal: AbortSignal.timeout(8_000),
        });
      } catch (err) {
        console.warn("[miniApp] handoff notify failed", redactSecrets(err));
      }
      return c.json({
        ok: true,
        handoff: {
          kind: session.kind,
          slug: session.slug,
          creator_id: session.creatorId,
          expires_at_ms: session.expiresAtMs,
        },
        message: `Пришли фото для @${session.slug} в чат с ботом.`,
      });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.delete("/webapp/api/creators/:id/media/handoff", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const creatorId = c.req.param("id");
    if (!CREATOR_ID_RE.test(creatorId)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный креатор." }, 400);
    }
    const active = getMediaHandoff(auth.ownerId);
    if (active && active.creatorId !== creatorId) {
      return c.json({ ok: false, error: "bad_request", message: "Активна загрузка другого креатора." }, 400);
    }
    clearMediaHandoff(auth.ownerId);
    return c.json({ ok: true, cancelled: true });
  });

  app.get("/webapp/api/support", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      return c.json({ ok: true, summary: await auth.deps.supportSummary(auth.ownerId) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/support/threads/:id", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const threadId = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(threadId)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный чат." }, 400);
    }
    try {
      return c.json({ ok: true, thread: await auth.deps.supportThread(auth.ownerId, threadId) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/disputes/:id", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const disputeId = c.req.param("id").trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(disputeId)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный ID диспута." }, 400);
    }
    try {
      return c.json({ ok: true, dispute: await auth.deps.dispute(auth.ownerId, disputeId) });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/ai/escalations", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      const limitRaw = Number(c.req.query("limit") || 40);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 100) : 40;
      const { items, generatedAt } = await auth.deps.aiEscalations(auth.ownerId, limit);
      const presented = items.map(presentMiniAppEscalation);
      const openItems = filterEscalations(presented, "open", auth.ownerId);
      return c.json({
        ok: true,
        items: presented,
        open_count: openItems.length,
        generated_at: generatedAt,
      });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/ai/escalations/:id", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    const id = c.req.param("id").trim();
    if (!isEscalationId(id)) {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный ID эскалации." }, 400);
    }
    try {
      const escalation = presentMiniAppEscalation(await auth.deps.aiEscalationDetail(auth.ownerId, id));
      return c.json({ ok: true, escalation });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.post("/webapp/api/ai/escalations/:id/action", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    if (!auth.deps.assistantEnabled) {
      return c.json(
        {
          ok: false,
          error: "assistant_disabled",
          message: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
        },
        403
      );
    }
    const id = c.req.param("id").trim();
    let body: {
      action?: string;
      answer_text?: string;
      reason?: string;
      p0_reason?: string;
      confirm?: boolean;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный JSON." }, 400);
    }
    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (!(AI_ESC_ACTIONS as readonly string[]).includes(action)) {
      return c.json({ ok: false, error: "bad_request", message: "Действие не разрешено." }, 400);
    }
    try {
      const result = await runMiniAppEscalationAction(
        auth.ownerId,
        id,
        {
          action: action as AiEscMiniAction,
          answer_text: typeof body.answer_text === "string" ? body.answer_text : undefined,
          reason: typeof body.reason === "string" ? body.reason : undefined,
          p0_reason: typeof body.p0_reason === "string" ? body.p0_reason : undefined,
          confirm: body.confirm === true,
        },
        {
          detail: auth.deps.aiEscalationDetail,
          runAction: auth.deps.aiRunAction,
        }
      );
      if (!result.ok) {
        const status = result.error === "bad_request" ? 400 : 502;
        return c.json(result, status as 400);
      }
      if (result.executed && result.escalation) {
        return c.json({ ...result, escalation: presentMiniAppEscalation(result.escalation) });
      }
      return c.json(result);
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/ai/rules", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      const assistant = String(c.req.query("assistant") || "all").trim() || "all";
      const rules = await auth.deps.aiRules(auth.ownerId, assistant);
      return c.json({ ok: true, rules });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.post("/webapp/api/ai/rules/action", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    if (!auth.deps.assistantEnabled) {
      return c.json(
        {
          ok: false,
          error: "assistant_disabled",
          message: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
        },
        403
      );
    }
    let body: {
      action?: string;
      rule_id?: string;
      assistant?: string;
      snapshot?: unknown;
      confirm?: boolean;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный JSON." }, 400);
    }
    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (!(AI_RULE_ACTIONS as readonly string[]).includes(action)) {
      return c.json({ ok: false, error: "bad_request", message: "Действие не разрешено." }, 400);
    }
    try {
      const result = await runMiniAppRuleAction(
        auth.ownerId,
        {
          action: action as AiRuleMiniAction,
          rule_id: typeof body.rule_id === "string" ? body.rule_id : undefined,
          assistant: typeof body.assistant === "string" ? body.assistant : undefined,
          snapshot: body.snapshot,
          confirm: body.confirm === true,
        },
        {
          list: auth.deps.aiRules,
          detail: auth.deps.aiRuleDetail,
          createDraft: auth.deps.aiCreateDraft,
          updateDraft: auth.deps.aiUpdateDraft,
          runAction: auth.deps.aiRunAction,
        }
      );
      if (!result.ok) {
        const status =
          result.error === "needs_confirm" ? 409 : result.error === "bad_request" ? 400 : 502;
        return c.json(result, status as 400);
      }
      return c.json(result);
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.get("/webapp/api/ai/audit", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    try {
      const escalationId = String(c.req.query("escalation_id") || "").trim() || undefined;
      const ruleId = String(c.req.query("rule_id") || "").trim() || undefined;
      const limitRaw = Number(c.req.query("limit") || 20);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 20;
      const data = await auth.deps.aiAudit(auth.ownerId, {
        escalation_id: escalationId,
        rule_id: ruleId,
        limit,
      });
      return c.json({ ok: true, ...data });
    } catch (err) {
      return mapApiError(c, err);
    }
  });

  app.post("/webapp/api/actions/run", async (c) => {
    const auth = await requireMiniAppOwner(c);
    if (!auth.ok) return auth.res;
    if (!auth.deps.assistantEnabled) {
      return c.json(
        {
          ok: false,
          error: "assistant_disabled",
          message: "Режим управления выключен (OWNER_ASSISTANT_ENABLED=false).",
        },
        403
      );
    }

    let body: {
      action?: string;
      object_type?: string;
      object_id?: string;
      payload?: Record<string, unknown>;
      confirm?: boolean;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, error: "bad_request", message: "Некорректный JSON." }, 400);
    }

    const action = typeof body.action === "string" ? body.action.trim() : "";
    const objectType = typeof body.object_type === "string" ? body.object_type.trim() : "";
    const objectId = typeof body.object_id === "string" ? body.object_id.trim() : "";
    if (!ALLOWED_MINIAPP_ACTIONS.has(action) || !objectType || !objectId) {
      return c.json({ ok: false, error: "bad_request", message: "Действие не разрешено." }, 400);
    }
    if (action === "support.reply_chat" && !auth.deps.mailEnabled) {
      return c.json(
        {
          ok: false,
          error: "mail_disabled",
          message: "Отправка сообщений выключена (OWNER_MAIL_ENABLED=false).",
        },
        403
      );
    }

    try {
      const issued = await auth.deps.issue(auth.ownerId, {
        action,
        object_type: objectType,
        object_id: objectId,
        ...(body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
          ? { payload: body.payload }
          : {}),
      });
      const stepRes = await auth.deps.step(auth.ownerId, issued.token);
      if (stepRes.executed) {
        return c.json({ ok: true, executed: true, step: stepRes });
      }
      if (stepRes.needs_confirm && stepRes.confirm_token) {
        if (body.confirm !== true) {
          return c.json({
            ok: true,
            executed: false,
            needs_confirm: true,
            preview: stepRes.preview ?? null,
            expected_status: stepRes.expected_status ?? null,
          });
        }
        const execRes = await auth.deps.execute(auth.ownerId, stepRes.confirm_token);
        return c.json({ ok: true, executed: execRes.executed, execute: execRes });
      }
      return c.json({ ok: false, error: "upstream", message: "Неожиданный ответ сайта." }, 502);
    } catch (err) {
      return mapApiError(c, err);
    }
  });
}
