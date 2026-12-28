import assert from "node:assert/strict";
import { test } from "node:test";
import { DIGEST_META_DAILY, DIGEST_META_WEEKLY } from "../owner-assistant/scheduler.js";
import {
  followupHasDeliveryKeys,
  rebuildFollowups,
  seedDigestDatesIfEmpty,
  type FollowupRebuildDeps,
} from "./rebuildFollowups.js";
import type { Session } from "./db/sessions.js";

function memoryDeps(rows: unknown[]): FollowupRebuildDeps & {
  tracked: Array<{ escalationId: string; sessionId: string }>;
  delivered: string[];
  sessions: Map<string, Session>;
  meta: Map<string, string>;
} {
  const sessions = new Map<string, Session>();
  const meta = new Map<string, string>();
  const tracked: Array<{ escalationId: string; sessionId: string }> = [];
  const delivered: string[] = [];
  return {
    tracked,
    delivered,
    sessions,
    meta,
    fetchFollowups: async () => ({ ok: true, status: 200, data: rows }),
    getMeta: async (key) => meta.get(key) ?? "",
    setMeta: async (key, value) => {
      meta.set(key, value);
    },
    now: new Date("2026-12-28T08:00:00Z"),
    timeZone: "Asia/Jerusalem",
    ensureSessionWithId: async (input) => {
      const existing = sessions.get(input.id);
      if (existing) return existing;
      const session: Session = {
        id: input.id,
        channel: input.channel,
        externalUserId: input.externalUserId,
        status: "open",
        slots: {},
        messages: [],
        createdAt: "t",
        updatedAt: "t",
      };
      sessions.set(session.id, session);
      return session;
    },
    getOrCreateOpenSession: async (channel, externalUserId) => {
      for (const session of sessions.values()) {
        if (
          session.channel === channel &&
          session.externalUserId === externalUserId &&
          session.status === "open"
        ) {
          return session;
        }
      }
      const session: Session = {
        id: `sess-${externalUserId}`,
        channel,
        externalUserId,
        status: "open",
        slots: {},
        messages: [],
        createdAt: "t",
        updatedAt: "t",
      };
      sessions.set(session.id, session);
      return session;
    },
    trackEscalation: async (input) => {
      tracked.push({
        escalationId: input.escalationId,
        sessionId: input.sessionId,
      });
      return {
        escalationId: input.escalationId,
        sessionId: input.sessionId,
        question: input.question,
        status: "pending",
        createdAt: "t",
        updatedAt: "t",
      };
    },
    applyEscalationStatusRow: async (row) => {
      delivered.push(String(row.escalation_id));
    },
  };
}

test("rebuild skips rows with empty session_id and empty telegram_user_id", async () => {
  assert.equal(followupHasDeliveryKeys({ session_id: "", telegram_user_id: "" }), false);
  const deps = memoryDeps([
    {
      escalation_id: "old-web",
      status: "answered",
      question: "secret question",
      answer: "yes",
      session_id: "",
      telegram_user_id: "",
    },
    {
      escalation_id: "tg-1",
      status: "open",
      question: "q",
      session_id: "",
      telegram_user_id: "555",
    },
    {
      escalation_id: "sess-1",
      status: "answered",
      question: "q2",
      answer: "host reply",
      session_id: "session-abc",
      telegram_user_id: "",
    },
  ]);
  const result = await rebuildFollowups(deps);
  assert.equal(result.fetched, 3);
  assert.equal(result.skippedNoKeys, 1);
  assert.equal(result.tracked, 2);
  assert.equal(result.leftOpen, 1);
  assert.equal(result.delivered, 1);
  assert.deepEqual(
    deps.tracked.map((row) => row.escalationId).sort(),
    ["sess-1", "tg-1"]
  );
  assert.deepEqual(deps.delivered, ["sess-1"]);
  assert.equal(deps.sessions.has("session-abc"), true);
  assert.equal(deps.sessions.get("session-abc")?.channel, "web");
});

test("empty digest meta is seeded to the local date without sending", async () => {
  const meta = new Map<string, string>();
  const seeded = await seedDigestDatesIfEmpty({
    getMeta: async (key) => meta.get(key) ?? "",
    setMeta: async (key, value) => {
      meta.set(key, value);
    },
    now: new Date("2026-12-28T08:00:00Z"),
    timeZone: "Asia/Jerusalem",
  });
  assert.equal(seeded, true);
  assert.equal(meta.get(DIGEST_META_DAILY), "2026-12-28");
  assert.equal(meta.get(DIGEST_META_WEEKLY), "2026-12-28");
  const again = await seedDigestDatesIfEmpty({
    getMeta: async (key) => meta.get(key) ?? "",
    setMeta: async (key, value) => {
      meta.set(key, value);
    },
    now: new Date("2026-12-29T08:00:00Z"),
    timeZone: "Asia/Jerusalem",
  });
  assert.equal(again, false);
  assert.equal(meta.get(DIGEST_META_DAILY), "2026-12-28");
});

test("rebuild does not call Neon and fails closed when followups HTTP fails", async () => {
  const deps = memoryDeps([]);
  deps.fetchFollowups = async () => ({
    ok: false,
    status: 503,
    error: "service_unavailable",
  });
  await assert.rejects(() => rebuildFollowups(deps), /service_unavailable/);
});
