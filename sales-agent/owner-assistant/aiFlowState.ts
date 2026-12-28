import { ensureSchema, getSql } from "../shared/db/pg.js";
import type { AiRuleSnapshot } from "./aiOwnerApi.js";

export type AiFlowKind =
  | "esc_edit"
  | "esc_dismiss_other"
  | "esc_approve_confirm"
  | "rule_wizard"
  | "rule_test_text"
  | "rule_import_wait"
  | "template_edit"
  | "none";

export type RuleWizardState = {
  step: 1 | 2 | 3 | 4 | 5;
  assistant: string;
  snapshot: AiRuleSnapshot;
  editRuleId?: string;
};

export type AiFlowState = {
  ownerId: string;
  kind: AiFlowKind;
  payload: Record<string, unknown>;
  expiresAt: number;
};

const TTL_MS = 30 * 60_000;

export type AiFlowStore = {
  get(ownerId: string): Promise<AiFlowState | null>;
  set(state: AiFlowState): Promise<void>;
  clear(ownerId: string): Promise<void>;
};

export function memoryAiFlowStore(): AiFlowStore & { rows: Map<string, AiFlowState> } {
  const rows = new Map<string, AiFlowState>();
  return {
    rows,
    async get(ownerId) {
      const s = rows.get(ownerId);
      if (!s) return null;
      if (s.expiresAt <= Date.now()) {
        rows.delete(ownerId);
        return null;
      }
      return { ...s, payload: { ...s.payload } };
    },
    async set(state) {
      rows.set(state.ownerId, { ...state, payload: { ...state.payload } });
    },
    async clear(ownerId) {
      rows.delete(ownerId);
    },
  };
}

export const pgAiFlowStore: AiFlowStore = {
  async get(ownerId) {
    try {
      await ensureSchema();
      const rows = (await getSql()`
        SELECT owner_id, kind, payload_json, expires_at
        FROM it_assistant.owner_flow_state
        WHERE owner_id = ${ownerId} AND expires_at > NOW()
        LIMIT 1
      `) as Array<{
        owner_id: string;
        kind: string;
        payload_json: unknown;
        expires_at: string;
      }>;
      const r = rows[0];
      if (!r) return null;
      const payload =
        typeof r.payload_json === "string"
          ? (JSON.parse(r.payload_json) as Record<string, unknown>)
          : ((r.payload_json as Record<string, unknown>) ?? {});
      return {
        ownerId: r.owner_id,
        kind: r.kind as AiFlowKind,
        payload,
        expiresAt: Date.parse(r.expires_at),
      };
    } catch {
      // Fail closed: no active flow → do not block owner/sales dialogue.
      return null;
    }
  },
  async set(state) {
    try {
      await ensureSchema();
      const expiresIso = new Date(state.expiresAt).toISOString();
      const payloadJson = JSON.stringify(state.payload);
      await getSql()`
        INSERT INTO it_assistant.owner_flow_state (owner_id, kind, payload_json, expires_at, updated_at)
        VALUES (
          ${state.ownerId},
          ${state.kind},
          ${payloadJson},
          ${expiresIso},
          NOW()
        )
        ON CONFLICT (owner_id) DO UPDATE SET
          kind = EXCLUDED.kind,
          payload_json = EXCLUDED.payload_json,
          expires_at = EXCLUDED.expires_at,
          updated_at = NOW()
      `;
    } catch {
      /* best-effort */
    }
  },
  async clear(ownerId) {
    try {
      await ensureSchema();
      await getSql()`DELETE FROM it_assistant.owner_flow_state WHERE owner_id = ${ownerId}`;
    } catch {
      /* best-effort */
    }
  },
};

export async function startFlow(
  store: AiFlowStore,
  ownerId: string,
  kind: AiFlowKind,
  payload: Record<string, unknown>,
  now = Date.now()
): Promise<void> {
  await store.set({
    ownerId,
    kind,
    payload,
    expiresAt: now + TTL_MS,
  });
}

export function defaultWizardSnapshot(): AiRuleSnapshot {
  return {
    name: "",
    priority: 50,
    stop_processing: true,
    enabled: true,
    dry_run: true,
    match: {},
    actions: {},
    guidance_text: "",
    tags: [],
  };
}
