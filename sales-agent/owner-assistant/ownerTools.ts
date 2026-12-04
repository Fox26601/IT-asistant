import type { InlineKeyboard } from "grammy";
import { SchemaType, type FunctionDeclaration } from "@google/generative-ai";
import {
  fetchDigest,
  fetchOrders,
  fetchOwnerAudit,
  fetchOwnerDispute,
  fetchOwnerIntake,
  fetchStuck,
  fetchSupportSummary,
  ownerApiErrorText,
  type AuditEntry,
  type IntakePauseStatus,
  type OwnerApiDeps,
  type OwnerDigest,
  type OwnerDisputeStatus,
  type OwnerOrderItem,
  type OwnerStuckReport,
  type SupportSummary,
} from "./ownerApi.js";
import {
  formatDigest,
  formatDisputeStatus,
  formatIntakeStatus,
  formatOrders,
  formatStuck,
} from "./digestFormat.js";
import { OWNER_MAIL_DEFAULT_MAILBOX } from "../mail/ownerMailGovernance.js";
import { createMailDraft, renderDraftCard, type OwnerMailDeps } from "./mailFlow.js";
import { ORDER_ID_RE, isMailOrderKind, isTemplateId, templateContent } from "./mailTemplates.js";
import { createDraftForThread, formatReplyCard, type OwnerSupportDeps } from "./supportFlow.js";
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN, formatSupportSummary } from "./supportDrafts.js";
import { safeIso, safeText } from "./textSafety.js";

export type DialogueCard = { text: string; keyboard?: InlineKeyboard };

export type ToolResult =
  | { ok: true; modelText: string; cards: DialogueCard[] }
  | { ok: false; error: string };

/** Read-only data sources for the dialogue; every call goes through the site's /api/owner/*. */
export type OwnerDialogueReads = {
  orders(id: string, q: { kind?: string; status?: string; limit?: number }): Promise<OwnerOrderItem[]>;
  stuck(id: string, limit: number): Promise<OwnerStuckReport>;
  digest(id: string, period: "daily" | "weekly"): Promise<OwnerDigest>;
  intake(id: string): Promise<IntakePauseStatus>;
  audit(id: string, q: { object_type?: string; object_id?: string; limit?: number }): Promise<AuditEntry[]>;
  supportSummary(id: string): Promise<SupportSummary>;
  dispute(id: string, disputeId: string): Promise<OwnerDisputeStatus>;
};

export function makeDialogueReads(deps?: OwnerApiDeps): OwnerDialogueReads {
  return {
    orders: (id, q) => fetchOrders(id, q, deps),
    stuck: (id, limit) => fetchStuck(id, limit, deps),
    digest: (id, period) => fetchDigest(id, period, deps),
    intake: (id) => fetchOwnerIntake(id, deps),
    audit: (id, q) => fetchOwnerAudit(id, q, deps),
    supportSummary: (id) => fetchSupportSummary(id, deps),
    dispute: (id, disputeId) => fetchOwnerDispute(id, disputeId, deps),
  };
}

export const defaultDialogueReads: OwnerDialogueReads = makeDialogueReads();

/** Draft creation only: the owner confirms or sends from the card buttons. */
export type DialogueDrafts = {
  replyDraft(ownerId: string, threadRef: string): Promise<DialogueCard | { error: string }>;
  mailDraft(
    ownerId: string,
    orderKind: string,
    orderId: string,
    template: string
  ): Promise<DialogueCard | { error: string }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function defaultDialogueDrafts(
  support: OwnerSupportDeps,
  mail: OwnerMailDeps,
  reads: Pick<OwnerDialogueReads, "supportSummary"> = defaultDialogueReads
): DialogueDrafts {
  return {
    async replyDraft(ownerId, threadRef) {
      if (!support.assistantEnabled) return { error: "assistant_disabled" };
      const ref = threadRef.replace(/^#/, "").toLowerCase();
      const summary = await reads.supportSummary(ownerId);
      const matches = summary.threads.filter(
        (t) => UUID_RE.test(t.thread_id) && t.thread_id.toLowerCase().endsWith(ref)
      );
      if (matches.length !== 1) return { error: matches.length ? "ambiguous_thread_ref" : "thread_not_found" };
      const made = await createDraftForThread(ownerId, matches[0].thread_id, support);
      if (!made) return { error: "draft_failed" };
      return formatReplyCard(made.draft, made.customer, support.mailEnabled());
    },
    async mailDraft(ownerId, orderKind, orderId, template) {
      if (!mail.assistantEnabled) return { error: "assistant_disabled" };
      if (!isTemplateId(template)) return { error: "unknown_template" };
      const content = templateContent(template, orderId);
      const res = await createMailDraft(
        {
          ownerId,
          mailbox: OWNER_MAIL_DEFAULT_MAILBOX,
          subject: content.subject,
          text: content.text,
          target: "order",
          orderKind,
          orderId,
        },
        mail
      );
      if (!res.ok) return { error: res.error };
      return renderDraftCard(res.draft, mail.mailEnabled());
    },
  };
}

export type ToolDeps = {
  reads: OwnerDialogueReads;
  drafts: DialogueDrafts;
};

/** Per-conversation-turn state shared by the tool calls. */
export type ToolSession = {
  ownerId: string;
  /** "<kind>:<id>" of orders returned by read tools in this turn; drafts may only target these. */
  seenOrders: Set<string>;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export type OwnerTool<A = unknown> = {
  name: string;
  declaration: FunctionDeclaration;
  parse(args: unknown): Parsed<A>;
  run(args: A, session: ToolSession, deps: ToolDeps): Promise<ToolResult>;
};

const MODEL_TEXT_MAX = 3500;
const TAG_RE = /<\s*\/?\s*untrusted_customer_data\s*>/gi;

/** Server-rendered data enters the model only inside the isolation tags; the tag itself is neutralised. */
export function wrapUntrusted(text: string): string {
  const body = text.replace(TAG_RE, "[tag]");
  const clipped = body.length > MODEL_TEXT_MAX ? `${body.slice(0, MODEL_TEXT_MAX - 1)}…` : body;
  return `${UNTRUSTED_OPEN}\n${clipped}\n${UNTRUSTED_CLOSE}`;
}

function asRecord(args: unknown): Record<string, unknown> {
  return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

const ALLOWED_KEYS_ERROR = "unexpected_argument";

function onlyKeys(rec: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(rec).every((k) => allowed.includes(k));
}

function intArg(v: unknown, min: number, max: number, dflt: number): number | null {
  if (v === undefined || v === null) return dflt;
  const n = typeof v === "number" ? v : NaN;
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function readResult(text: string, cards?: string[]): ToolResult {
  const list = cards ?? [text];
  return { ok: true, modelText: wrapUntrusted(text), cards: list.map((t) => ({ text: t })) };
}

const ORDER_KINDS = ["payment", "booking", "customs", "physical"] as const;

const getOrders: OwnerTool<{ kind: string; status?: string; limit: number }> = {
  name: "get_orders",
  declaration: {
    name: "get_orders",
    description:
      "List recent orders of one kind, or only those waiting for owner action (status=open: bookings, customs, physical).",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        kind: { type: SchemaType.STRING, format: "enum", enum: [...ORDER_KINDS], description: "Order kind." },
        status: { type: SchemaType.STRING, format: "enum", enum: ["open"], description: "Only items awaiting action." },
        limit: { type: SchemaType.INTEGER, description: "1-10, default 10." },
      },
      required: ["kind"],
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["kind", "status", "limit"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const kind = typeof rec.kind === "string" ? rec.kind : "";
    if (!(ORDER_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "invalid_kind" };
    if (rec.status !== undefined && rec.status !== "open") return { ok: false, error: "invalid_status" };
    const limit = intArg(rec.limit, 1, 10, 10);
    if (limit === null) return { ok: false, error: "invalid_limit" };
    return { ok: true, value: { kind, status: rec.status as string | undefined, limit } };
  },
  async run(a, session, deps) {
    const items = await deps.reads.orders(session.ownerId, { kind: a.kind, status: a.status, limit: a.limit });
    for (const it of items) {
      if (isMailOrderKind(it.kind) && ORDER_ID_RE.test(it.id)) session.seenOrders.add(`${it.kind}:${it.id}`);
    }
    const title = a.status === "open" ? `Ждут действия: ${a.kind}` : `Последние: ${a.kind}`;
    return readResult(formatOrders(title, items));
  },
};

const getDigest: OwnerTool<{ period: "daily" | "weekly" }> = {
  name: "get_digest",
  declaration: {
    name: "get_digest",
    description: "Sales and operations digest: paid orders, revenue, subscriptions, disputes, failures.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        period: { type: SchemaType.STRING, format: "enum", enum: ["daily", "weekly"], description: "Default daily." },
      },
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["period"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const period = rec.period ?? "daily";
    if (period !== "daily" && period !== "weekly") return { ok: false, error: "invalid_period" };
    return { ok: true, value: { period } };
  },
  async run(a, session, deps) {
    return readResult(formatDigest(await deps.reads.digest(session.ownerId, a.period)));
  },
};

const getStuck: OwnerTool<{ limit: number }> = {
  name: "get_stuck_items",
  declaration: {
    name: "get_stuck_items",
    description: "Bookings, customs and physical orders overdue beyond the configured thresholds.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { limit: { type: SchemaType.INTEGER, description: "1-20, default 20." } },
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["limit"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const limit = intArg(rec.limit, 1, 20, 20);
    if (limit === null) return { ok: false, error: "invalid_limit" };
    return { ok: true, value: { limit } };
  },
  async run(a, session, deps) {
    const report = await deps.reads.stuck(session.ownerId, a.limit);
    for (const it of report.items ?? []) {
      if (isMailOrderKind(it.kind) && ORDER_ID_RE.test(it.id)) session.seenOrders.add(`${it.kind}:${it.id}`);
    }
    return readResult(formatStuck(report));
  },
};

const getIntake: OwnerTool<Record<string, never>> = {
  name: "get_intake_status",
  declaration: {
    name: "get_intake_status",
    description: "Whether booking and custom-order intake is paused.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  parse(args) {
    return onlyKeys(asRecord(args), []) ? { ok: true, value: {} } : { ok: false, error: ALLOWED_KEYS_ERROR };
  },
  async run(_a, session, deps) {
    return readResult(formatIntakeStatus(await deps.reads.intake(session.ownerId)));
  },
};

export function formatAuditEntries(items: AuditEntry[]): string {
  if (!items.length) return "🧾 Аудит\nЗаписей нет.";
  const rows = items.slice(0, 20).map((a) => {
    const parts = [
      safeIso(a.created_at),
      safeText(a.action, 40),
      `${safeText(a.object_type, 24)}:${safeText(a.object_id, 40)}`,
      safeText(a.outcome, 24),
      a.reason ? safeText(a.reason, 80) : "",
    ].filter(Boolean);
    return `• ${parts.join(" · ")}`;
  });
  return ["🧾 Аудит действий владельца", ...rows].join("\n");
}

const getAudit: OwnerTool<{ object_type?: string; object_id?: string; limit: number }> = {
  name: "get_audit_log",
  declaration: {
    name: "get_audit_log",
    description: "Recent owner action audit entries, optionally for one object.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        object_type: { type: SchemaType.STRING, description: "e.g. customs_request, legacy_booking, payment_dispute." },
        object_id: { type: SchemaType.STRING, description: "Object id." },
        limit: { type: SchemaType.INTEGER, description: "1-20, default 10." },
      },
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["object_type", "object_id", "limit"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const type = rec.object_type;
    if (type !== undefined && (typeof type !== "string" || !/^[a-z_]{1,40}$/.test(type))) {
      return { ok: false, error: "invalid_object_type" };
    }
    const id = rec.object_id;
    if (id !== undefined && (typeof id !== "string" || !ORDER_ID_RE.test(id))) {
      return { ok: false, error: "invalid_object_id" };
    }
    const limit = intArg(rec.limit, 1, 20, 10);
    if (limit === null) return { ok: false, error: "invalid_limit" };
    return { ok: true, value: { object_type: type as string | undefined, object_id: id as string | undefined, limit } };
  },
  async run(a, session, deps) {
    return readResult(formatAuditEntries(await deps.reads.audit(session.ownerId, a)));
  },
};

const getSupport: OwnerTool<Record<string, never>> = {
  name: "get_support_summary",
  declaration: {
    name: "get_support_summary",
    description:
      "Support inbox summary: chats waiting for a reply, guest requests, AI escalations, voice tickets. Contains customer text.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  parse(args) {
    return onlyKeys(asRecord(args), []) ? { ok: true, value: {} } : { ok: false, error: ALLOWED_KEYS_ERROR };
  },
  async run(_a, session, deps) {
    return readResult(formatSupportSummary(await deps.reads.supportSummary(session.ownerId)));
  },
};

const getDispute: OwnerTool<{ dispute_id: string }> = {
  name: "get_dispute",
  declaration: {
    name: "get_dispute",
    description: "Read-only status of one payment dispute: stage, deadline, evidence, audit trail.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { dispute_id: { type: SchemaType.STRING, description: "Dispute id from an alert or /dispute." } },
      required: ["dispute_id"],
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["dispute_id"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const id = typeof rec.dispute_id === "string" ? rec.dispute_id.trim() : "";
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return { ok: false, error: "invalid_dispute_id" };
    return { ok: true, value: { dispute_id: id } };
  },
  async run(a, session, deps) {
    return readResult(formatDisputeStatus(await deps.reads.dispute(session.ownerId, a.dispute_id)));
  },
};

const createReplyDraft: OwnerTool<{ thread_ref: string }> = {
  name: "create_reply_draft",
  declaration: {
    name: "create_reply_draft",
    description:
      "Create a DRAFT reply for a support chat listed by get_support_summary. Nothing is sent; the owner reviews the draft and presses a button to send.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { thread_ref: { type: SchemaType.STRING, description: "Short #ref of the chat from the summary." } },
      required: ["thread_ref"],
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["thread_ref"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const ref = typeof rec.thread_ref === "string" ? rec.thread_ref.trim().replace(/^#/, "") : "";
    if (!/^[A-Za-z0-9-]{6,36}$/.test(ref)) return { ok: false, error: "invalid_thread_ref" };
    return { ok: true, value: { thread_ref: ref } };
  },
  async run(a, session, deps) {
    const res = await deps.drafts.replyDraft(session.ownerId, a.thread_ref);
    if ("error" in res) return { ok: false, error: res.error };
    return {
      ok: true,
      modelText: "Draft created and shown to the owner with send buttons. Nothing has been sent.",
      cards: [res],
    };
  },
};

const MAIL_TEMPLATE_IDS = ["u", "s", "d", "t"] as const;

const createMailDraftTool: OwnerTool<{ order_kind: string; order_id: string; template: string }> = {
  name: "create_mail_draft",
  declaration: {
    name: "create_mail_draft",
    description:
      "Create a DRAFT e-mail to the customer of an order already returned by a read tool in this conversation, from a fixed template (u=status update, s=shipped, d=delay, t=thanks). Nothing is sent; the owner presses a button to send.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        order_kind: { type: SchemaType.STRING, format: "enum", enum: [...ORDER_KINDS] },
        order_id: { type: SchemaType.STRING, description: "Order id as returned by get_orders or get_stuck_items." },
        template: { type: SchemaType.STRING, format: "enum", enum: [...MAIL_TEMPLATE_IDS] },
      },
      required: ["order_kind", "order_id", "template"],
    },
  },
  parse(args) {
    const rec = asRecord(args);
    if (!onlyKeys(rec, ["order_kind", "order_id", "template"])) return { ok: false, error: ALLOWED_KEYS_ERROR };
    const kind = typeof rec.order_kind === "string" ? rec.order_kind : "";
    if (!isMailOrderKind(kind)) return { ok: false, error: "invalid_order_kind" };
    const id = typeof rec.order_id === "string" ? rec.order_id : "";
    if (!ORDER_ID_RE.test(id)) return { ok: false, error: "invalid_order_id" };
    const template = typeof rec.template === "string" ? rec.template : "";
    if (!isTemplateId(template)) return { ok: false, error: "invalid_template" };
    return { ok: true, value: { order_kind: kind, order_id: id, template } };
  },
  async run(a, session, deps) {
    if (!session.seenOrders.has(`${a.order_kind}:${a.order_id}`)) {
      return { ok: false, error: "order_not_listed_yet: call get_orders or get_stuck_items first" };
    }
    const res = await deps.drafts.mailDraft(session.ownerId, a.order_kind, a.order_id, a.template);
    if ("error" in res) return { ok: false, error: res.error };
    return {
      ok: true,
      modelText: "Draft created and shown to the owner with send buttons. Nothing has been sent.",
      cards: [res],
    };
  },
};

const TOOL_LIST: readonly OwnerTool<any>[] = [
  getOrders,
  getDigest,
  getStuck,
  getIntake,
  getAudit,
  getSupport,
  getDispute,
  createReplyDraft,
  createMailDraftTool,
];

const TOOL_MAP: ReadonlyMap<string, OwnerTool<any>> = new Map(TOOL_LIST.map((t) => [t.name, t]));

export const OWNER_TOOL_NAMES: readonly string[] = TOOL_LIST.map((t) => t.name);
export const OWNER_TOOL_DECLARATIONS: FunctionDeclaration[] = TOOL_LIST.map((t) => t.declaration);

/** Validates and runs one model-requested call; anything outside the registry is rejected without side effects. */
export async function executeOwnerTool(
  name: unknown,
  args: unknown,
  session: ToolSession,
  deps: ToolDeps
): Promise<ToolResult> {
  const tool = typeof name === "string" ? TOOL_MAP.get(name) : undefined;
  if (!tool) return { ok: false, error: "unknown_tool" };
  const parsed = tool.parse(args);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  try {
    return await tool.run(parsed.value, session, deps);
  } catch (err) {
    return { ok: false, error: ownerApiErrorText(err) };
  }
}
