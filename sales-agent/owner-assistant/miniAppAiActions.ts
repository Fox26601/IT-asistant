/**
 * Mini App AI escalation/rules action helpers (HF /api/owner/ai/* via aiOwnerApi).
 */
import {
  isMoneyOrLegalTopic,
  runAiAction,
  snapshotFromRule,
  type AiActionName,
  type AiEscalation,
  type AiOwnerApiDeps,
  type AiRoutingRule,
  type AiRuleSnapshot,
} from "./aiOwnerApi.js";
import { OwnerApiError } from "./ownerApi.js";
import {
  isP0DismissReason,
  P0_REASON_REQUIRED,
  p0DismissReasonOptions,
  requiresP0DismissReason,
  type DismissReasonOption,
} from "./escalationDismissReasons.js";

export const AI_ESC_ACTIONS = [
  "approve",
  "approve_edit",
  "dismiss",
  "handoff",
  "close",
] as const;

export type AiEscMiniAction = (typeof AI_ESC_ACTIONS)[number];

export const AI_RULE_ACTIONS = ["toggle", "create", "update", "delete"] as const;
export type AiRuleMiniAction = (typeof AI_RULE_ACTIONS)[number];

const ESC_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RULE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isEscalationId(id: string): boolean {
  return ESC_ID_RE.test(id);
}

export function isRuleId(id: string): boolean {
  return RULE_ID_RE.test(id);
}

export type AiEscActionResult =
  | { ok: true; executed: true; status: string; escalation: AiEscalation }
  | { ok: true; executed: false; needs_confirm: true; reason: string; preview?: string }
  | { ok: true; executed: false; needs_reason: true; reasons: DismissReasonOption[] }
  | { ok: false; error: string; message: string };

function needsDismissReason(esc: AiEscalation): AiEscActionResult {
  return { ok: true, executed: false, needs_reason: true, reasons: p0DismissReasonOptions(esc) };
}

export async function runMiniAppEscalationAction(
  ownerId: string,
  escalationId: string,
  input: {
    action: AiEscMiniAction;
    answer_text?: string;
    reason?: string;
    p0_reason?: string;
    confirm?: boolean;
  },
  deps: {
    detail(ownerId: string, id: string): Promise<AiEscalation>;
    runAction: typeof runAiAction;
    apiDeps?: AiOwnerApiDeps;
  }
): Promise<AiEscActionResult> {
  if (!isEscalationId(escalationId)) {
    return { ok: false, error: "bad_request", message: "Некорректный ID эскалации." };
  }
  const esc = await deps.detail(ownerId, escalationId);
  const action = input.action;

  if (action === "approve" || action === "approve_edit") {
    const answer =
      action === "approve_edit"
        ? String(input.answer_text || "").trim()
        : String(input.answer_text || esc.proposed_answer || "").trim();
    if (!answer) {
      return { ok: false, error: "bad_request", message: "Нет текста ответа для отправки." };
    }
    if (isMoneyOrLegalTopic(esc) && input.confirm !== true) {
      return {
        ok: true,
        executed: false,
        needs_confirm: true,
        reason: "money_legal",
        preview: answer.slice(0, 400),
      };
    }
    const name: AiActionName =
      action === "approve_edit" ? "ai.escalation.approve_edit" : "ai.escalation.approve";
    await deps.runAction(ownerId, name, {
      escalation_id: esc.id,
      answer_text: answer,
      reason: action === "approve_edit" ? "approved_edit" : "approved",
    });
  } else if (action === "dismiss" || action === "close") {
    const picked = String(input.p0_reason || "").trim();
    if (picked || requiresP0DismissReason(esc)) {
      if (!isP0DismissReason(esc, picked)) return needsDismissReason(esc);
      if (picked === "needs_human") {
        // Same as the bot. HornyFans silences the AI only while the row stays open.
        await deps.runAction(ownerId, "ai.escalation.handoff_human", { escalation_id: esc.id });
      } else {
        // Same call as the bot: runAiAction performs the HornyFans confirm step.
        await deps.runAction(ownerId, "ai.escalation.dismiss", {
          escalation_id: esc.id,
          reason: picked,
        });
      }
    } else {
      const reason =
        action === "close"
          ? "closed"
          : String(input.reason || "dismissed").trim().slice(0, 120) || "dismissed";
      try {
        await deps.runAction(ownerId, "ai.escalation.dismiss", {
          escalation_id: esc.id,
          reason,
        });
      } catch (err) {
        if (err instanceof OwnerApiError && err.code === P0_REASON_REQUIRED) {
          return needsDismissReason(esc);
        }
        throw err;
      }
    }
  } else if (action === "handoff") {
    await deps.runAction(ownerId, "ai.escalation.handoff_human", {
      escalation_id: esc.id,
    });
  } else {
    return { ok: false, error: "bad_request", message: "Действие не разрешено." };
  }

  let refreshed: AiEscalation;
  try {
    refreshed = await deps.detail(ownerId, escalationId);
  } catch {
    refreshed = esc;
  }
  return { ok: true, executed: true, status: refreshed.status, escalation: refreshed };
}

export function sanitizeRuleSnapshot(raw: unknown): AiRuleSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 80) : "";
  if (!name) return null;
  const priority = Number(o.priority);
  const match =
    o.match && typeof o.match === "object" && !Array.isArray(o.match)
      ? (o.match as AiRuleSnapshot["match"])
      : {};
  const actions =
    o.actions && typeof o.actions === "object" && !Array.isArray(o.actions)
      ? (o.actions as AiRuleSnapshot["actions"])
      : {};
  return {
    name,
    priority: Number.isFinite(priority) ? Math.max(0, Math.min(1000, Math.trunc(priority))) : 100,
    stop_processing: Boolean(o.stop_processing),
    enabled: o.enabled !== false,
    dry_run: o.dry_run !== false,
    match: {
      ...(typeof match.money_like === "boolean" ? { money_like: match.money_like } : {}),
      ...(Array.isArray(match.keywords_any)
        ? { keywords_any: match.keywords_any.map(String).slice(0, 20) }
        : {}),
      ...(Array.isArray(match.intent_any)
        ? { intent_any: match.intent_any.map(String).slice(0, 20) }
        : {}),
    },
    actions: {
      ...(actions.auto_approve ? { auto_approve: true } : {}),
      ...(actions.force_human ? { force_human: true } : {}),
    },
    guidance_text:
      typeof o.guidance_text === "string" ? o.guidance_text.trim().slice(0, 2000) : undefined,
    tags: Array.isArray(o.tags) ? o.tags.map(String).slice(0, 10) : undefined,
  };
}

export async function runMiniAppRuleAction(
  ownerId: string,
  input: {
    action: AiRuleMiniAction;
    rule_id?: string;
    assistant?: string;
    snapshot?: unknown;
    confirm?: boolean;
  },
  deps: {
    list(ownerId: string, assistant?: string): Promise<AiRoutingRule[]>;
    detail(ownerId: string, ruleId: string): Promise<AiRoutingRule>;
    createDraft(ownerId: string, assistant: string, snap: AiRuleSnapshot): Promise<string>;
    updateDraft(ownerId: string, ruleId: string, snap: AiRuleSnapshot): Promise<void>;
    runAction: typeof runAiAction;
  }
): Promise<{ ok: true; rule_id: string; rule?: AiRoutingRule } | { ok: false; error: string; message: string }> {
  const action = input.action;
  if (action === "create") {
    const snap = sanitizeRuleSnapshot(input.snapshot);
    if (!snap) return { ok: false, error: "bad_request", message: "Некорректный снимок правила." };
    const assistant = String(input.assistant || "all").trim() || "all";
    const ruleId = await deps.createDraft(ownerId, assistant, snap);
    await deps.runAction(ownerId, "ai.rule.publish", {
      rule_id: ruleId,
      snapshot: snap,
      message: "miniapp create",
    });
    let rule: AiRoutingRule | undefined;
    try {
      rule = await deps.detail(ownerId, ruleId);
    } catch {
      /* list refresh later */
    }
    return { ok: true, rule_id: ruleId, rule };
  }

  const ruleId = String(input.rule_id || "").trim();
  if (!isRuleId(ruleId)) {
    return { ok: false, error: "bad_request", message: "Некорректный ID правила." };
  }
  const rule = await deps.detail(ownerId, ruleId);

  if (action === "toggle") {
    const snap = snapshotFromRule(rule);
    snap.enabled = !snap.enabled;
    await deps.updateDraft(ownerId, ruleId, snap);
    await deps.runAction(ownerId, "ai.rule.publish", {
      rule_id: ruleId,
      snapshot: snap,
      message: snap.enabled ? "miniapp enable" : "miniapp disable",
    });
    return { ok: true, rule_id: ruleId, rule: { ...rule, ...snap, enabled: snap.enabled } };
  }

  if (action === "update") {
    const snap = sanitizeRuleSnapshot(input.snapshot) || snapshotFromRule(rule);
    await deps.updateDraft(ownerId, ruleId, snap);
    await deps.runAction(ownerId, "ai.rule.publish", {
      rule_id: ruleId,
      snapshot: snap,
      message: "miniapp update",
    });
    return { ok: true, rule_id: ruleId, rule: { ...rule, ...snap } };
  }

  if (action === "delete") {
    if (input.confirm !== true) {
      return { ok: false, error: "needs_confirm", message: "Нужно подтверждение удаления." };
    }
    const snap = snapshotFromRule(rule);
    snap.enabled = false;
    await deps.updateDraft(ownerId, ruleId, snap);
    await deps.runAction(ownerId, "ai.rule.publish", {
      rule_id: ruleId,
      snapshot: snap,
      message: "miniapp archive",
    });
    return { ok: true, rule_id: ruleId, rule: { ...rule, enabled: false } };
  }

  return { ok: false, error: "bad_request", message: "Действие не разрешено." };
}

export { OwnerApiError };
