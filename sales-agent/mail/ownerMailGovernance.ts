/**
 * Governance layer over existing corpMail (Resend/SMTP).
 * Does not add a new mail transport — only policy, approvals, rate limits, audit.
 */
import { sendCorpMail, mailConfigured, type CorpMailPayload } from "./corpMail.js";
import {
  isOwnerMailSuspended,
  requestApproval,
} from "../sales-manager/control/supervisorPlane.js";
import { appendSiteAudit } from "../sales-manager/siteApi.js";

export type SenderIdentity = "owner" | "support" | "billing" | "brand";

export type GovernedMailRequest = {
  identity: SenderIdentity;
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  templateClass?: string;
  /** When true, require site approval before send. */
  requiresApproval?: boolean;
  requestedBy?: string;
  /** Approved approval id from supervisor plane. */
  approvalId?: string;
};

const allowDomains = new Set<string>();
const denyDomains = new Set<string>(["example-blocked.test"]);
const denyExact = new Set<string>();

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60 * 60 * 1000;

const allowedTemplates = new Set([
  "support_reply",
  "billing_notice",
  "ops_notice",
  "generic",
]);

export function configureMailAllowlist(domains: string[]): void {
  allowDomains.clear();
  for (const d of domains) {
    const x = d.trim().toLowerCase();
    if (x) allowDomains.add(x);
  }
}

export function configureMailDenylist(domains: string[], exact: string[] = []): void {
  denyDomains.clear();
  denyExact.clear();
  for (const d of domains) {
    const x = d.trim().toLowerCase();
    if (x) denyDomains.add(x);
  }
  for (const e of exact) {
    const x = e.trim().toLowerCase();
    if (x) denyExact.add(x);
  }
}

function domainOf(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 0) return "";
  return email.slice(at + 1).toLowerCase();
}

function rateOk(key: string): boolean {
  const now = Date.now();
  const cur = rateBuckets.get(key);
  if (!cur || now >= cur.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (cur.count >= RATE_LIMIT) return false;
  cur.count += 1;
  return true;
}

export type GovernedMailResult =
  | { ok: true; messageId: string; provider: string }
  | {
      ok: false;
      error:
        | "suspended"
        | "not_configured"
        | "denylist"
        | "allowlist"
        | "rate_limited"
        | "template_forbidden"
        | "approval_required"
        | "send_failed";
      detail?: string;
      approval_id?: string;
    };

/**
 * Send on behalf of owner/brand only after policy checks.
 * Sensitive classes without approvalId create a pending approval and refuse send.
 */
export async function sendGovernedOwnerMail(
  req: GovernedMailRequest
): Promise<GovernedMailResult> {
  if (isOwnerMailSuspended()) {
    return { ok: false, error: "suspended" };
  }
  if (!mailConfigured()) {
    return { ok: false, error: "not_configured" };
  }

  const to = req.to.trim().toLowerCase();
  const subject = req.subject.trim();
  const text = req.text.trim();
  if (!to || !subject || !text) {
    return { ok: false, error: "send_failed", detail: "missing_fields" };
  }

  const template = (req.templateClass || "generic").trim() || "generic";
  if (!allowedTemplates.has(template)) {
    return { ok: false, error: "template_forbidden", detail: template };
  }

  if (denyExact.has(to) || denyDomains.has(domainOf(to))) {
    await appendSiteAudit({
      actor: req.requestedBy || "system",
      role: "system",
      event_type: "mail.governance_denylist",
      subject_type: "email",
      subject_id: to,
      payload: { identity: req.identity, template },
    });
    return { ok: false, error: "denylist" };
  }
  if (allowDomains.size > 0 && !allowDomains.has(domainOf(to))) {
    return { ok: false, error: "allowlist" };
  }

  const rateKey = `${req.identity}:${domainOf(to)}:${template}`;
  if (!rateOk(rateKey)) {
    return { ok: false, error: "rate_limited" };
  }

  const needsApproval =
    req.requiresApproval === true ||
    req.identity === "owner" ||
    template === "billing_notice";

  if (needsApproval && !req.approvalId) {
    const approval = await requestApproval({
      actionType: "send_owner_mail",
      requestedBy: req.requestedBy || "voice_agent",
      requestedRole: "voice_agent",
      subjectType: "email",
      subjectId: to,
      reason: subject.slice(0, 200),
      payload: {
        identity: req.identity,
        template,
        to,
      },
    });
    let approvalId = "";
    if (approval.ok && approval.data && typeof approval.data === "object") {
      approvalId = String(
        (approval.data as { approval?: { id?: string } }).approval?.id || ""
      );
    }
    return {
      ok: false,
      error: "approval_required",
      approval_id: approvalId || undefined,
    };
  }

  try {
    const payload: CorpMailPayload = {
      to,
      subject,
      text,
      replyTo: req.replyTo,
    };
    const sent = await sendCorpMail(payload);
    await appendSiteAudit({
      actor: req.requestedBy || "system",
      role: "system",
      event_type: "mail.sent",
      subject_type: "email",
      subject_id: to,
      payload: {
        identity: req.identity,
        template,
        provider: sent.provider,
        approval_id: req.approvalId || null,
      },
    });
    return { ok: true, messageId: sent.messageId, provider: sent.provider };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: "send_failed", detail: detail.slice(0, 300) };
  }
}
