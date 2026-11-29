/**
 * Supervisor control plane: request / decide approvals via HornyFans perimeter.
 * Root-chat UX routes through these helpers; site persists audit trail.
 */
import {
  appendSiteAudit,
  createApproval,
  decideApproval,
  type SiteApiResult,
} from "../siteApi.js";

export type SupervisorRole =
  | "owner"
  | "coordinator"
  | "voice_agent"
  | "operator"
  | "observer"
  | "system";

export type ApprovalActionType =
  | "send_owner_mail"
  | "policy_override"
  | "suspend_voice"
  | "release_recording"
  | "outbound_campaign"
  | "other";

export async function requestApproval(input: {
  actionType: ApprovalActionType;
  requestedBy: string;
  requestedRole?: SupervisorRole;
  subjectType?: string;
  subjectId?: string;
  reason?: string;
  payload?: Record<string, unknown>;
}): Promise<SiteApiResult> {
  return createApproval({
    action_type: input.actionType,
    requested_by: input.requestedBy,
    requested_role: input.requestedRole || "voice_agent",
    subject_type: input.subjectType || "",
    subject_id: input.subjectId || "",
    reason: input.reason || "",
    payload: input.payload || {},
  });
}

export async function resolveApproval(input: {
  approvalId: string;
  decision: "approved" | "denied" | "canceled";
  decidedBy: string;
  decidedRole?: SupervisorRole;
  note?: string;
}): Promise<SiteApiResult> {
  const result = await decideApproval(input.approvalId, {
    decision: input.decision,
    decided_by: input.decidedBy,
    decided_role: input.decidedRole || "coordinator",
    note: input.note || "",
  });
  await appendSiteAudit({
    actor: input.decidedBy,
    role: input.decidedRole || "coordinator",
    event_type: "supervisor.approval_decision",
    subject_type: "voice_approval",
    subject_id: input.approvalId,
    payload: { decision: input.decision },
  });
  return result;
}

/** In-process feature kill switches (process-local; pair with site approvals). */
let voiceSuspended = false;
let ownerMailSuspended = false;

export function isVoiceSuspended(): boolean {
  return voiceSuspended;
}

export function isOwnerMailSuspended(): boolean {
  return ownerMailSuspended;
}

export function setVoiceSuspended(v: boolean): void {
  voiceSuspended = v;
}

export function setOwnerMailSuspended(v: boolean): void {
  ownerMailSuspended = v;
}
