import { Hono } from "hono";
import { config } from "../../config/env.js";
import {
  createSession,
  getSessionById,
  saveSession,
  type DealSlots,
} from "../../sales-manager/db/sessions.js";
import { handleUserTurn } from "../../sales-manager/agent/dialogue.js";
import {
  SUGGESTED_PAGE_PATHS,
  type SuggestedPage,
} from "../../sales-manager/agent/prompts.js";
import {
  notifyOwnerLead,
  notifyOwnerOpsAlert,
  sendOwnerPrivateText,
} from "../../messaging/ownerNotify.js";
import { handleOwnerEvent } from "../../owner-assistant/ownerEventHandler.js";
import { deliverEscalationFromSite } from "../../sales-manager/escalationPoller.js";
import { pgAiCbStore } from "../../owner-assistant/aiOpaqueTokens.js";
import { handleRenderDeploy } from "../../owner-assistant/renderDeploy.js";
import {
  renderDisputeEvidence,
  type DisputeRendererDeps,
} from "../../owner-assistant/disputeRenderer.js";
import { mountMiniAppRoutes } from "../../owner-assistant/miniAppRoutes.js";
import { pgEventStore } from "../../owner-assistant/stores.js";
import {
  sendCorpMail,
  validateCorpMailHeaders,
  decodeCorpMailAttachments,
  mailConfigured,
  mailStatus,
  kiniksSmtpConfigured,
  resolveMailbox,
  type CorpMailAttachment,
} from "../../mail/corpMail.js";
import {
  RESUME_PDF_FILENAME,
  ResumePdfError,
  downloadResumePdf,
} from "../../mail/resumePdf.js";
import { voiceTurnWebhook } from "../../messaging/voice/gateway.js";
import {
  isOwnerMailSuspended,
  isVoiceSuspended,
} from "../../sales-manager/control/supervisorPlane.js";
import { createCorsMiddleware } from "../security/cors.js";
import {
  authorizeSiteWebhookSecret,
  authorizeWebhookSecret,
  unauthorized,
} from "../security/webhookAuth.js";
import { clientKey, rateLimit } from "../security/rateLimit.js";
import { redactSecrets, safeErrorDetail } from "../security/redact.js";
import { scrubBuyerFacingText } from "../security/aiExfilGuard.js";
import { clientIpFromHeaders } from "../security/clientIp.js";

/** In-process ops-alert dedupe: fingerprint → last sent ms. */
const opsAlertDedupe = new Map<string, number>();
const OPS_ALERT_DEDUPE_MS = 15 * 60 * 1000;

type BookingInbound = {
  order_id?: string;
  meeting_type?: string;
  service?: string;
  slot?: string;
  price_usd?: number | string;
  notes?: string;
};

type LeadBody = {
  name?: string;
  contact?: string;
  message?: string;
  email?: string;
  phone?: string;
  topic?: string;
  source?: string;
  page?: string;
  buyer_gender?: string;
  buyer_gender_custom?: string;
  booking?: BookingInbound;
  /** Optional buyer IP forwarded by HornyFans (preferred over proxy hop). */
  client_ip?: string;
  user_agent?: string;
  telegram_user_id?: string;
};

function handoffUrl(sessionId: string): string | undefined {
  if (!config.botUsername) return undefined;
  return `https://t.me/${config.botUsername}?start=web_${sessionId}`;
}

function normalizeSuggestedPage(raw: string | undefined): SuggestedPage | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/^\//, "")
    .split(/[?#]/)[0]
    ?.split("/")[0];
  if (!cleaned) return null;
  return (SUGGESTED_PAGE_PATHS as readonly string[]).includes(cleaned)
    ? (cleaned as SuggestedPage)
    : null;
}

/** Derive CTA pages for the site widget from topic/page heuristics. */
export function deriveSuggestedPages(input: {
  topic?: string;
  page?: string;
  hasBooking?: boolean;
  message?: string;
}): SuggestedPage[] {
  const out = new Set<SuggestedPage>();
  const fromPage = normalizeSuggestedPage(input.page);
  if (fromPage) out.add(fromPage);

  const blob = `${input.topic || ""} ${input.message || ""}`.toLowerCase();
  if (/\bcustom/.test(blob)) out.add("customs");
  if (/\b(book|booking|session|webcam|meet)/.test(blob)) out.add("book");
  if (/\b(browse|catalog|creator|practice)/.test(blob)) out.add("browse");
  if (input.hasBooking) out.add("book");

  if (out.size === 0) {
    out.add("book");
    out.add("browse");
  }
  return [...out];
}

function seedLeadSlots(body: LeadBody, contact: string): DealSlots {
  const booking = body.booking || {};
  const bookingNotes = [
    body.message,
    booking.notes ? `Booking notes: ${booking.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const slots: DealSlots = {
    clientName: body.name,
    contact,
    notes: bookingNotes || undefined,
    topic: body.topic,
    source: body.source,
    page: body.page,
    buyerGender: body.buyer_gender,
    buyerGenderCustom: body.buyer_gender_custom,
    orderId: booking.order_id,
    meetingType: booking.meeting_type,
    service: booking.service,
    slot: booking.slot,
    priceUsd: booking.price_usd,
  };

  if (booking.service && !slots.need) slots.need = booking.service;
  if (booking.meeting_type && !slots.format) slots.format = booking.meeting_type;
  if (booking.slot && !slots.preferredDateTime) {
    slots.preferredDateTime = booking.slot;
  }
  if (booking.price_usd != null && !slots.budgetOrPackage) {
    slots.budgetOrPackage = `$${booking.price_usd}`;
  }

  return slots;
}

function rateLimited(
  c: { req: { header: (name: string) => string | undefined } },
  route: string,
  limit: number,
  windowMs: number
) {
  return rateLimit(clientKey(c, route), { limit, windowMs });
}

export function createWebApp(deps: { renderEvidence?: DisputeRendererDeps } = {}) {
  const app = new Hono();
  app.use("*", createCorsMiddleware());
  mountMiniAppRoutes(app);

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/health/details", async (c) => {
    if (!authorizeWebhookSecret(c)) return unauthorized(c);
    let escalationsApi = false;
    try {
      const { escalationsAvailable } = await import(
        "../../sales-manager/siteApi.js"
      );
      escalationsApi = await escalationsAvailable();
    } catch {
      escalationsApi = false;
    }
    return c.json({
      ok: true,
      hasGemini: Boolean(config.geminiApiKey),
      hasTelegram: Boolean(config.telegramToken),
      hasOwnerChat: Boolean(config.ownerChatId),
      botUsername: config.botUsername || null,
      publicBaseUrl: config.publicBaseUrl,
      siteBaseUrl: config.siteBaseUrl,
      hasSiteSecret: Boolean(config.siteWebhookSecret),
      escalationsApi,
      opsAlert: true,
      voice: {
        turnWebhook: true,
        suspended: isVoiceSuspended(),
      },
      mockCalendar: config.allowMock,
      mail: mailStatus(),
      ownerMail: {
        governance: true,
        suspended: isOwnerMailSuspended(),
      },
      /** @deprecated use mail — kept during Vercel migrate */
      smtp: mailStatus(),
      runtime: config.isVercel ? "vercel" : "node",
      database: Boolean(config.databaseUrl),
      telegramWebhook: {
        expectedUrl: `${config.publicBaseUrl}/telegram/webhook/…`,
        publicBaseUrl: config.publicBaseUrl,
      },
    });
  });

  /**
   * Voice media gateway → ConversationCore turn.
   * Auth: x-webhook-secret. Body: messaging/voice/gateway VoiceTurnRequest.
   */
  app.post("/webhooks/voice-turn", async (c) => {
    const rl = rateLimited(c, "voice-turn", 120, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!authorizeWebhookSecret(c)) return unauthorized(c);
    if (isVoiceSuspended()) {
      return c.json({ error: "voice_suspended" }, 503);
    }
    return voiceTurnWebhook(c);
  });

  /**
   * Site ops alerts → owner Telegram (same bot/chat as leads).
   * Auth: header x-webhook-secret only (no ?secret=).
   */
  app.post("/webhooks/ops-alert", async (c) => {
    const rl = rateLimited(c, "ops-alert", 60, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!authorizeSiteWebhookSecret(c)) return unauthorized(c);

    let body: {
      severity?: string;
      code?: string;
      fingerprint?: string;
      count?: number;
      text?: string;
      meta?: Record<string, unknown>;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }

    const textBody = (body.text || "").trim();
    if (!textBody) {
      return c.json({ error: "text required" }, 400);
    }
    const code = (body.code || "ops.unknown").trim() || "ops.unknown";
    const severity = (body.severity || "P1").trim().toUpperCase() || "P1";
    const fingerprint = (body.fingerprint || `${severity}:${code}`).trim();

    const now = Date.now();
    const last = opsAlertDedupe.get(fingerprint) || 0;
    if (last && now - last < OPS_ALERT_DEDUPE_MS) {
      return c.json({
        ok: true,
        deduped: true,
        fingerprint,
        cooldown_ms: OPS_ALERT_DEDUPE_MS - (now - last),
      });
    }
    if (opsAlertDedupe.size > 500) {
      for (const [k, ts] of opsAlertDedupe) {
        if (now - ts > OPS_ALERT_DEDUPE_MS) opsAlertDedupe.delete(k);
      }
    }

    const sent = await notifyOwnerOpsAlert({
      severity,
      code,
      fingerprint,
      count: body.count,
      text: textBody,
      meta: body.meta,
    });
    if (!sent) {
      return c.json({ ok: false, error: "telegram_send_failed" }, 502);
    }
    opsAlertDedupe.set(fingerprint, now);
    return c.json({ ok: true, deduped: false, fingerprint });
  });

  /**
   * Signed owner events from the site (payments, disputes, staff actions).
   * Auth: HMAC-SHA256 over "<unix>.<body>" (X-Owner-Timestamp, X-Owner-Signature), ±300s.
   */
  app.post("/webhooks/owner-event", async (c) => {
    const rl = rateLimited(c, "owner-event", 120, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const result = await handleOwnerEvent(
      {
        rawBody: await c.req.text(),
        timestampHeader: c.req.header("x-owner-timestamp"),
        signatureHeader: c.req.header("x-owner-signature"),
      },
      {
        secrets: [
          config.ownerNotifyWebhookSecret,
          config.ownerNotifyWebhookSecretPrev,
        ],
        store: pgEventStore,
        send: sendOwnerPrivateText,
        attachActions: config.ownerAssistantEnabled,
        aiCbStore: pgAiCbStore,
        ownerTelegramId: config.ownerUserIds[0] || config.ownerUserId || undefined,
        publicBaseUrl: config.publicBaseUrl,
        deliverBuyerFollowUp: async (event) => {
          const escalationId = String(
            event.data.escalation_id || event.data.id || ""
          ).trim();
          if (escalationId) await deliverEscalationFromSite(escalationId);
        },
      }
    );
    return c.json(result.body, result.status as 200);
  });

  /** Render deploy status (Svix-signed webhook). */
  app.post("/webhooks/render-deploy", async (c) => {
    const rl = rateLimited(c, "render-deploy", 60, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const result = await handleRenderDeploy(
      {
        rawBody: await c.req.text(),
        webhookId: c.req.header("webhook-id"),
        timestampHeader: c.req.header("webhook-timestamp"),
        signatureHeader: c.req.header("webhook-signature"),
      },
      {
        secret: config.renderDeployWebhookSecret,
        store: pgEventStore,
        send: sendOwnerPrivateText,
      }
    );
    return c.json(result.body, result.status as 200);
  });

  /**
   * Isolated dispute evidence renderer (Phase 4A).
   * Auth: X-Evidence-Renderer-Secret; strict SSRF allowlist on SITE_BASE_URL evidence-view.
   */
  app.post("/internal/render-evidence", async (c) => {
    const rl = rateLimited(c, "render-evidence", 60, 60_000);
    if (!rl.allowed) {
      return c.json({ ok: false, error: "rate_limited" }, 429);
    }
    let body: {
      dispute_id?: string;
      evidence_view_url?: string;
      unblur_frames?: boolean;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, error: "invalid_json" }, 400);
    }
    const result = await renderDisputeEvidence(
      {
        secretHeader: c.req.header("x-evidence-renderer-secret"),
        body,
      },
      deps.renderEvidence
    );
    return c.json(result.body, result.status as 200);
  });

  /**
   * One-off corp outbound mail (PayPal Support, ops).
   * Auth: x-webhook-secret. Default mailbox From is SMTP_FROM via SMTP_*
   * (Resend only when RESEND_API_KEY is configured). mailbox=kiniks uses
   * KINIKS_SMTP_FROM. MAIL_FROM is the Resend From only.
   * Optional mailbox: "default" | "kiniks". Unknown value is 400.
   * No SMTP_FROM_NAME.
   */
  app.post("/webhooks/corp-mail", async (c) => {
    const rl = rateLimited(c, "corp-mail", 10, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!authorizeWebhookSecret(c)) return unauthorized(c);

    let body: {
      to?: string;
      subject?: string;
      text?: string;
      replyTo?: string;
      confirm?: string;
      mailbox?: unknown;
      attachResume?: unknown;
      attachments?: unknown;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }

    const mailbox = resolveMailbox(body.mailbox);
    if (!mailbox.ok) {
      return c.json(
        {
          error: "unknown_mailbox",
          detail: 'mailbox must be "default" or "kiniks". Omit it to use default.',
        },
        400
      );
    }
    if (body.confirm !== "SEND") {
      return c.json(
        {
          error: "confirm_required",
          detail: 'Pass confirm: "SEND" to actually send.',
        },
        400
      );
    }
    if (!body.to?.trim() || !body.subject?.trim() || !body.text?.trim()) {
      return c.json({ error: "to, subject, and text required" }, 400);
    }
    if (
      typeof body.to !== "string" ||
      typeof body.subject !== "string" ||
      typeof body.text !== "string"
    ) {
      return c.json({ error: "to, subject, and text must be strings" }, 400);
    }
    const headerError = validateCorpMailHeaders({
      to: body.to,
      subject: body.subject,
      replyTo: body.replyTo,
    });
    if (headerError) {
      return c.json({ error: headerError }, 400);
    }

    if (
      body.attachResume !== undefined &&
      body.attachResume !== true &&
      body.attachResume !== false
    ) {
      return c.json({ error: "invalid_attach_resume" }, 400);
    }

    const decoded = decodeCorpMailAttachments(body.attachments);
    if (!decoded.ok) {
      return c.json({ error: decoded.error }, 400);
    }
    const attachments: CorpMailAttachment[] = [...(decoded.attachments ?? [])];

    if (body.attachResume === true) {
      try {
        const pdf = await downloadResumePdf();
        attachments.push({
          filename: RESUME_PDF_FILENAME,
          content: pdf,
          contentType: "application/pdf",
        });
      } catch (err) {
        const code =
          err instanceof ResumePdfError ? err.code : "resume_pdf_download_failed";
        return c.json({ error: code }, 400);
      }
    }

    if (mailbox.mailbox === "kiniks" && !kiniksSmtpConfigured()) {
      return c.json(
        {
          error: "mail_not_configured",
          detail:
            "Kiniks SMTP is not configured. Set KINIKS_SMTP_HOST, KINIKS_SMTP_PORT, KINIKS_SMTP_TLS_MODE, KINIKS_SMTP_USER, KINIKS_SMTP_PASSWORD, KINIKS_SMTP_FROM.",
          mail: mailStatus(),
        },
        503
      );
    }
    if (mailbox.mailbox === "default" && !mailConfigured()) {
      return c.json(
        {
          error: "mail_not_configured",
          detail:
            "Prefer RESEND_API_KEY + MAIL_FROM (or SMTP_FROM). SMTP_* remains a fallback. Do not set SMTP_FROM_NAME.",
          mail: mailStatus(),
        },
        503
      );
    }

    try {
      const result = await sendCorpMail({
        to: body.to,
        subject: body.subject,
        text: body.text,
        replyTo: body.replyTo,
        mailbox: mailbox.mailbox,
        ...(attachments.length ? { attachments } : {}),
      });
      console.log(
        `[corp-mail] mailbox=${mailbox.mailbox} provider=${result.provider} to=${scrubBuyerFacingText(body.to.trim())} subject=${body.subject.trim().slice(0, 80)} id=${result.messageId}`
      );
      return c.json({
        ok: true,
        mailbox: mailbox.mailbox,
        messageId: result.messageId,
        provider: result.provider,
      });
    } catch (err) {
      console.error("[corp-mail]", redactSecrets(err));
      return c.json(
        {
          error: "send_failed",
          detail: safeErrorDetail(err),
        },
        502
      );
    }
  });

  app.post("/webhooks/site-lead", async (c) => {
    const rl = rateLimited(c, "site-lead", 120, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!authorizeSiteWebhookSecret(c)) return unauthorized(c);

    let body: LeadBody = {};
    try {
      body = (await c.req.json()) as LeadBody;
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }

    try {
      const contact =
        body.contact || body.email || body.phone || "web-unknown";
      const externalUserId = `web:${contact}:${Date.now()}`;
      const slots = seedLeadSlots(body, contact);
      const session = await createSession("web", externalUserId, slots);

      const seedParts = [
        "New website lead started a booking conversation.",
        body.name ? `Name: ${body.name}` : "",
        `Contact: ${contact}`,
        body.topic ? `Topic: ${body.topic}` : "",
        body.source ? `Source: ${body.source}` : "",
        body.page ? `Page: ${body.page}` : "",
        body.buyer_gender ? `Buyer gender: ${body.buyer_gender}` : "",
        body.buyer_gender_custom
          ? `Buyer gender custom: ${body.buyer_gender_custom}`
          : "",
        body.message ? `Initial message: ${body.message}` : "",
        body.booking?.order_id
          ? `Existing booking order_id: ${body.booking.order_id} — call fetch_booking_status with this id.`
          : "",
        body.booking?.service
          ? `Booking service: ${body.booking.service}`
          : "",
        body.booking?.meeting_type
          ? `Meeting type: ${body.booking.meeting_type}`
          : "",
        body.booking?.slot ? `Slot: ${body.booking.slot}` : "",
        body.booking?.price_usd != null
          ? `Price USD: ${body.booking.price_usd}`
          : "",
        "Acknowledge the lead, ask the next qualifying question, and invite them to continue in Telegram if a bot username is configured.",
        "Use fetch_catalog before stating any prices. Point to checkout only with the links from the site facts.",
      ];

      const seed = seedParts.filter(Boolean).join("\n");
      const clientIp =
        String(body.client_ip || "").trim() ||
        clientIpFromHeaders((n) => c.req.header(n));
      const userAgent =
        String(body.user_agent || "").trim() ||
        String(c.req.header("user-agent") || "").trim();

      let assistantReply = "";
      let dialogueError: string | undefined;
      try {
        const turn = await handleUserTurn(session, seed, {
          channel: "web",
          client_ip: clientIp || undefined,
          user_agent: userAgent || undefined,
          telegram_user_id: String(body.telegram_user_id || "").trim() || undefined,
        });
        assistantReply = turn.reply;
      } catch (err) {
        console.error("[web lead dialogue]", redactSecrets(err));
        dialogueError = safeErrorDetail(err);
        assistantReply =
          "Thanks for reaching out — please continue the booking chat in Telegram.";
      }

      const url = handoffUrl(session.id);
      if (url) {
        session.slots.notes =
          `${session.slots.notes || ""}\nTelegram handoff: ${url}`.trim();
        await saveSession(session);
      }

      const suggestedPages = deriveSuggestedPages({
        topic: body.topic,
        page: body.page,
        message: body.message,
        hasBooking: Boolean(body.booking?.order_id),
      });

      await notifyOwnerLead({
        sessionId: session.id,
        name: body.name,
        contact,
        message: body.message,
        handoffUrl: url,
      });

      return c.json({
        ok: true,
        sessionId: session.id,
        reply: assistantReply,
        continueInTelegram: url,
        suggestedPages,
        dialogueError,
      });
    } catch (err) {
      console.error("[web lead]", redactSecrets(err));
      return c.json(
        {
          error: "internal",
          detail: safeErrorDetail(err),
        },
        500
      );
    }
  });

  /** Optional: continue a web session by id (for embedded chat later). */
  app.post("/webhooks/site-message", async (c) => {
    const rl = rateLimited(c, "site-message", 180, 60_000);
    if (!rl.allowed) {
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!authorizeSiteWebhookSecret(c)) return unauthorized(c);
    let body: {
      sessionId?: string;
      message?: string;
      client_ip?: string;
      user_agent?: string;
      telegram_user_id?: string;
    } = {};
    try {
      body = (await c.req.json()) as {
        sessionId?: string;
        message?: string;
        client_ip?: string;
        user_agent?: string;
        telegram_user_id?: string;
      };
    } catch {
      return c.json({ error: "invalid json" }, 400);
    }
    if (!body.sessionId || !body.message?.trim()) {
      return c.json({ error: "sessionId and message required" }, 400);
    }
    const session = await getSessionById(body.sessionId);
    if (!session) return c.json({ error: "session not found" }, 404);
    try {
      const clientIp =
        String(body.client_ip || "").trim() ||
        clientIpFromHeaders((n) => c.req.header(n));
      const userAgent =
        String(body.user_agent || "").trim() ||
        String(c.req.header("user-agent") || "").trim();
      const turn = await handleUserTurn(session, body.message.trim(), {
        channel: "web",
        client_ip: clientIp || undefined,
        user_agent: userAgent || undefined,
        telegram_user_id: String(body.telegram_user_id || "").trim() || undefined,
      });
      return c.json({
        ok: true,
        reply: turn.reply,
        status: turn.session.status,
        booked: turn.booked,
        suggestedPages: deriveSuggestedPages({
          topic: session.slots.topic,
          page: session.slots.page,
          message: body.message,
          hasBooking: Boolean(session.slots.orderId),
        }),
      });
    } catch (err) {
      console.error("[web message]", redactSecrets(err));
      return c.json(
        {
          ok: false,
          error: "dialogue_failed",
          detail: safeErrorDetail(err),
          status: session.status,
        },
        200
      );
    }
  });

  return app;
}
