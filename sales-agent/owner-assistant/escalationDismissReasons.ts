import type { AiEscalation } from "./aiOwnerApi.js";

export const P0_REASON_REQUIRED = "p0_reason_required";

export type DismissReasonOption = { code: string; label: string };

/**
 * Shared dismiss reasons. `botCode` is what the /escalations keyboard binds;
 * `p0Code` is the value accepted by HornyFans aiowner.AllowedP0DismissReasons.
 */
export const DISMISS_REASONS = [
  { botCode: "already_in_rules", p0Code: "already_in_rules", label: "Уже в правилах" },
  { botCode: "irrelevant", p0Code: "irrelevant", label: "Нерелевантно" },
  { botCode: "spam", p0Code: "spam", label: "Спам" },
  { botCode: "need_human", p0Code: "needs_human", label: "Нужен человек" },
  { botCode: "other", p0Code: "other", label: "Другое" },
] as const;

/**
 * HornyFans computes `is_p0` on the detail endpoint with the same rule it
 * enforces on dismiss. `priority` and `require_2step` are not that rule.
 */
export function requiresP0DismissReason(
  esc: Pick<AiEscalation, "is_p0" | "priority" | "dispute_id">
): boolean {
  if (typeof esc.is_p0 === "boolean") return esc.is_p0;
  return esc.priority === 0 || Boolean(esc.dispute_id?.trim());
}

export function p0DismissReasonOptions(
  esc: Pick<AiEscalation, "p0_dismiss_reasons">
): DismissReasonOption[] {
  const allowed = esc.p0_dismiss_reasons?.length
    ? esc.p0_dismiss_reasons
    : DISMISS_REASONS.map((r) => r.p0Code as string);
  const known: DismissReasonOption[] = DISMISS_REASONS.filter((r) => allowed.includes(r.p0Code)).map(
    (r) => ({ code: r.p0Code, label: r.label })
  );
  const extra = allowed
    .filter((code) => !known.some((r) => r.code === code))
    .map((code) => ({ code, label: code }));
  return [...known, ...extra];
}

export function isP0DismissReason(
  esc: Pick<AiEscalation, "p0_dismiss_reasons">,
  reason: string
): boolean {
  return p0DismissReasonOptions(esc).some((r) => r.code === reason);
}
