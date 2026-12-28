import { randomBytes } from "node:crypto";
import { ensureSchema, getSql } from "../shared/db/pg.js";

export type AiCbKind = "esc" | "rule" | "confirm";

export type AiCbPayload = Record<string, unknown>;

export type AiCbToken = {
  id: string;
  kind: AiCbKind;
  ownerId: string;
  payload: AiCbPayload;
  expiresAt: number;
};

const TTL_MS = 15 * 60_000;

/** Opaque callback prefix: oe:<22> escalation, or:<22> rule, oc:<22> confirm. */
export function cbPrefix(kind: AiCbKind): "oe" | "or" | "oc" {
  if (kind === "esc") return "oe";
  if (kind === "rule") return "or";
  return "oc";
}

export function mintCbId(): string {
  return randomBytes(16).toString("base64url").slice(0, 22);
}

export function formatCbData(kind: AiCbKind, id: string, suffix = ""): string | null {
  const data = `${cbPrefix(kind)}:${id}${suffix}`;
  return Buffer.byteLength(data, "utf8") <= 64 ? data : null;
}

export function parseCbData(
  data: string
): { kind: AiCbKind; id: string; rest: string } | null {
  const m = /^(oe|or|oc):([A-Za-z0-9_-]{16,22})(.*)$/.exec(data.trim());
  if (!m) return null;
  const kind: AiCbKind = m[1] === "oe" ? "esc" : m[1] === "or" ? "rule" : "confirm";
  return { kind, id: m[2], rest: m[3] || "" };
}

export type AiCbStore = {
  put(token: AiCbToken): Promise<void>;
  get(id: string, ownerId: string): Promise<AiCbToken | null>;
};

export function memoryAiCbStore(): AiCbStore & { rows: Map<string, AiCbToken> } {
  const rows = new Map<string, AiCbToken>();
  return {
    rows,
    async put(token) {
      rows.set(token.id, { ...token, payload: { ...token.payload } });
    },
    async get(id, ownerId) {
      const t = rows.get(id);
      if (!t || t.ownerId !== ownerId) return null;
      if (t.expiresAt <= Date.now()) {
        rows.delete(id);
        return null;
      }
      return { ...t, payload: { ...t.payload } };
    },
  };
}

export const pgAiCbStore: AiCbStore = {
  async put(token) {
    await ensureSchema();
    const expiresIso = new Date(token.expiresAt).toISOString();
    const payloadJson = JSON.stringify(token.payload);
    await getSql()`
      INSERT INTO it_assistant.owner_ai_cb_tokens (id, kind, owner_id, payload_json, expires_at)
      VALUES (
        ${token.id},
        ${token.kind},
        ${token.ownerId},
        ${payloadJson},
        ${expiresIso}
      )
      ON CONFLICT (id) DO UPDATE SET
        kind = EXCLUDED.kind,
        owner_id = EXCLUDED.owner_id,
        payload_json = EXCLUDED.payload_json,
        expires_at = EXCLUDED.expires_at
    `;
  },
  async get(id, ownerId) {
    await ensureSchema();
    const rows = (await getSql()`
      SELECT id, kind, owner_id, payload_json, expires_at
      FROM it_assistant.owner_ai_cb_tokens
      WHERE id = ${id} AND owner_id = ${ownerId} AND expires_at > NOW()
      LIMIT 1
    `) as Array<{
      id: string;
      kind: string;
      owner_id: string;
      payload_json: unknown;
      expires_at: string;
    }>;
    const r = rows[0];
    if (!r) return null;
    const payload =
      typeof r.payload_json === "string"
        ? (JSON.parse(r.payload_json) as AiCbPayload)
        : ((r.payload_json as AiCbPayload) ?? {});
    return {
      id: r.id,
      kind: r.kind as AiCbKind,
      ownerId: r.owner_id,
      payload,
      expiresAt: Date.parse(r.expires_at),
    };
  },
};

export async function bindCb(
  store: AiCbStore,
  input: {
    kind: AiCbKind;
    ownerId: string;
    payload: AiCbPayload;
    now?: number;
    ttlMs?: number;
  }
): Promise<{ id: string; data: string }> {
  const now = input.now ?? Date.now();
  const id = mintCbId();
  await store.put({
    id,
    kind: input.kind,
    ownerId: input.ownerId,
    payload: input.payload,
    expiresAt: now + (input.ttlMs ?? TTL_MS),
  });
  const data = formatCbData(input.kind, id);
  if (!data) throw new Error("callback_data_too_long");
  return { id, data };
}
