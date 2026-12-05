/**
 * Owner Mini App ↔ bot photo handoff for creator card media (P4 / HOR-73).
 * In-memory only: single-owner ops bot; lost on process restart (owner restarts from Mini App).
 */

export type MediaHandoffKind = "card_pool" | "banner" | "avatar";

export type MediaHandoffPhase = "awaiting_photo" | "awaiting_accept";

export type MediaHandoffSession = {
  ownerId: string;
  creatorId: string;
  slug: string;
  kind: MediaHandoffKind;
  phase: MediaHandoffPhase;
  /** Expected cabinet version when handoff started (refresh before execute). */
  expectedVersion: number;
  adminPath?: string;
  /** Telegram file_id of the pending photo (awaiting_accept). */
  fileId?: string;
  /** HF storage_key after upload (awaiting_accept). */
  storageKey?: string;
  createdAtMs: number;
  expiresAtMs: number;
};

const TTL_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 32;

const sessions = new Map<string, MediaHandoffSession>();

function prune(now = Date.now()): void {
  for (const [k, s] of sessions) {
    if (s.expiresAtMs <= now) sessions.delete(k);
  }
  while (sessions.size > MAX_SESSIONS) {
    let oldestKey = "";
    let oldest = Number.POSITIVE_INFINITY;
    for (const [k, s] of sessions) {
      if (s.createdAtMs < oldest) {
        oldest = s.createdAtMs;
        oldestKey = k;
      }
    }
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
}

export function clearMediaHandoff(ownerId: string): boolean {
  return sessions.delete(String(ownerId));
}

export function getMediaHandoff(ownerId: string): MediaHandoffSession | undefined {
  prune();
  const s = sessions.get(String(ownerId));
  if (!s) return undefined;
  if (s.expiresAtMs <= Date.now()) {
    sessions.delete(String(ownerId));
    return undefined;
  }
  return s;
}

export function startMediaHandoff(input: {
  ownerId: string;
  creatorId: string;
  slug: string;
  kind: MediaHandoffKind;
  expectedVersion: number;
  adminPath?: string;
  nowMs?: number;
}): MediaHandoffSession {
  prune(input.nowMs);
  const now = input.nowMs ?? Date.now();
  const session: MediaHandoffSession = {
    ownerId: String(input.ownerId),
    creatorId: input.creatorId,
    slug: input.slug.replace(/^@/, ""),
    kind: input.kind,
    phase: "awaiting_photo",
    expectedVersion: Number(input.expectedVersion) || 0,
    adminPath: input.adminPath,
    createdAtMs: now,
    expiresAtMs: now + TTL_MS,
  };
  sessions.set(session.ownerId, session);
  return session;
}

export function markMediaHandoffPendingAccept(
  ownerId: string,
  patch: { fileId: string; storageKey: string }
): MediaHandoffSession | undefined {
  const s = getMediaHandoff(ownerId);
  if (!s || s.phase !== "awaiting_photo") return undefined;
  s.phase = "awaiting_accept";
  s.fileId = patch.fileId;
  s.storageKey = patch.storageKey;
  s.expiresAtMs = Date.now() + TTL_MS;
  sessions.set(s.ownerId, s);
  return s;
}

export function mediaHandoffKindLabel(kind: MediaHandoffKind): string {
  if (kind === "banner") return "баннера";
  if (kind === "avatar") return "аватара";
  return "фото карточки";
}

/** Callback data prefixes for bot accept/cancel. */
export const MEDIA_HANDOFF_CB = {
  accept: "mh:ok",
  reject: "mh:no",
  cancel: "mh:cancel",
} as const;

export function isMediaHandoffCallback(data: string): boolean {
  return data === MEDIA_HANDOFF_CB.accept || data === MEDIA_HANDOFF_CB.reject || data === MEDIA_HANDOFF_CB.cancel;
}

/** Test helper — wipe all sessions. */
export function resetMediaHandoffStoreForTests(): void {
  sessions.clear();
}
