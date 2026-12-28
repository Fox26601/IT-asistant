import { config } from "../config/env.js";
import { getMeta, setMeta } from "../shared/db/pg.js";
import { localClock, DIGEST_META_DAILY, DIGEST_META_WEEKLY } from "../owner-assistant/scheduler.js";
import { trackEscalation } from "./db/escalations.js";
import {
  ensureSessionWithId,
  getOrCreateOpenSession,
} from "./db/sessions.js";
import { applyEscalationStatusRow } from "./escalationPoller.js";
import {
  fetchEscalationFollowups,
  type EscalationFollowupRow,
  type SiteApiResult,
} from "./siteApi.js";

export type FollowupRebuildResult = {
  fetched: number;
  skippedNoKeys: number;
  tracked: number;
  delivered: number;
  leftOpen: number;
  digestDatesSeeded: boolean;
};

export type FollowupRebuildDeps = {
  fetchFollowups: () => Promise<SiteApiResult>;
  getMeta: (key: string) => Promise<string>;
  setMeta: (key: string, value: string) => Promise<void>;
  now: Date;
  timeZone: string;
  ensureSessionWithId: typeof ensureSessionWithId;
  getOrCreateOpenSession: typeof getOrCreateOpenSession;
  trackEscalation: typeof trackEscalation;
  applyEscalationStatusRow: typeof applyEscalationStatusRow;
};

function followupRows(data: unknown): EscalationFollowupRow[] {
  if (!Array.isArray(data)) return [];
  return data.filter(
    (row): row is EscalationFollowupRow =>
      Boolean(row) &&
      typeof row === "object" &&
      typeof (row as EscalationFollowupRow).escalation_id === "string"
  );
}

/** Old rows with neither session_id nor telegram_user_id cannot be addressed. */
export function followupHasDeliveryKeys(row: {
  session_id?: string;
  telegram_user_id?: string;
}): boolean {
  return Boolean(
    String(row.session_id || "").trim() || String(row.telegram_user_id || "").trim()
  );
}

export async function seedDigestDatesIfEmpty(deps: {
  getMeta: (key: string) => Promise<string>;
  setMeta: (key: string, value: string) => Promise<void>;
  now: Date;
  timeZone: string;
}): Promise<boolean> {
  const date = localClock(deps.now, deps.timeZone).date;
  let seeded = false;
  if (!(await deps.getMeta(DIGEST_META_DAILY))) {
    await deps.setMeta(DIGEST_META_DAILY, date);
    seeded = true;
  }
  if (!(await deps.getMeta(DIGEST_META_WEEKLY))) {
    await deps.setMeta(DIGEST_META_WEEKLY, date);
    seeded = true;
  }
  return seeded;
}

async function sessionIdForFollowup(
  row: EscalationFollowupRow,
  deps: FollowupRebuildDeps
): Promise<string | null> {
  const sessionId = row.session_id.trim();
  const telegramUserId = row.telegram_user_id.trim();
  if (sessionId) {
    const channel = telegramUserId ? "telegram" : "web";
    const externalUserId = telegramUserId || sessionId;
    await deps.ensureSessionWithId({
      id: sessionId,
      channel,
      externalUserId,
    });
    return sessionId;
  }
  if (telegramUserId) {
    const session = await deps.getOrCreateOpenSession("telegram", telegramUserId);
    return session.id;
  }
  return null;
}

/**
 * One-shot rebuild of it_assistant follow-up rows from HornyFans HTTP.
 * Does not read Neon. Skips rows with empty session_id and empty telegram_user_id.
 */
export async function rebuildFollowups(
  deps: FollowupRebuildDeps = defaultRebuildDeps()
): Promise<FollowupRebuildResult> {
  const result = await deps.fetchFollowups();
  if (!result.ok) {
    throw new Error(result.error || "followups_unavailable");
  }
  const rows = followupRows(result.data);
  const out: FollowupRebuildResult = {
    fetched: rows.length,
    skippedNoKeys: 0,
    tracked: 0,
    delivered: 0,
    leftOpen: 0,
    digestDatesSeeded: false,
  };

  for (const row of rows) {
    if (!followupHasDeliveryKeys(row)) {
      out.skippedNoKeys += 1;
      continue;
    }
    const sessionId = await sessionIdForFollowup(row, deps);
    if (!sessionId) {
      out.skippedNoKeys += 1;
      continue;
    }
    await deps.trackEscalation({
      escalationId: row.escalation_id,
      sessionId,
      question: row.question,
    });
    out.tracked += 1;

    const status = String(row.status || "").toLowerCase();
    if (status === "answered" || status === "dismissed") {
      await deps.applyEscalationStatusRow({
        escalation_id: row.escalation_id,
        status,
        answer: row.answer,
        session_id: sessionId,
        telegram_user_id: row.telegram_user_id,
        question: row.question,
        suppress_client_reply: Boolean(row.suppress_client_reply),
      });
      out.delivered += 1;
      continue;
    }
    out.leftOpen += 1;
  }

  out.digestDatesSeeded = await seedDigestDatesIfEmpty({
    getMeta: deps.getMeta,
    setMeta: deps.setMeta,
    now: deps.now,
    timeZone: deps.timeZone,
  });
  return out;
}

function defaultRebuildDeps(): FollowupRebuildDeps {
  return {
    fetchFollowups: fetchEscalationFollowups,
    getMeta,
    setMeta,
    now: new Date(),
    timeZone: config.ownerDigestTz,
    ensureSessionWithId,
    getOrCreateOpenSession,
    trackEscalation,
    applyEscalationStatusRow,
  };
}
