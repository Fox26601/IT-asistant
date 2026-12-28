import { ensureSchema, getSql } from "../shared/db/pg.js";
import type { EventStore } from "./ownerEventHandler.js";

export const pgEventStore: EventStore = {
  async claim(eventId, source) {
    await ensureSchema();
    const rows = await getSql()`
      INSERT INTO it_assistant.owner_notified_events (event_id, source, created_at)
      VALUES (${eventId}, ${source}, ${new Date().toISOString()})
      ON CONFLICT (event_id) DO NOTHING
      RETURNING event_id
    `;
    return rows.length > 0;
  },
  async release(eventId) {
    await ensureSchema();
    await getSql()`DELETE FROM it_assistant.owner_notified_events WHERE event_id = ${eventId}`;
  },
};

export type ReminderStore = {
  /** Subset of keys not reminded within the last `minGapMs`. */
  dueKeys(keys: string[], minGapMs: number, nowMs: number): Promise<string[]>;
  markSent(keys: string[], nowMs: number): Promise<void>;
};

export const pgReminderStore: ReminderStore = {
  async dueKeys(keys, minGapMs, nowMs) {
    if (!keys.length) return [];
    await ensureSchema();
    const rows = (await getSql()`
      SELECT item_key, last_sent_at FROM it_assistant.owner_reminder_state WHERE item_key = ANY(${keys})
    `) as Array<{ item_key: string; last_sent_at: string }>;
    const last = new Map(rows.map((r) => [r.item_key, Date.parse(r.last_sent_at)]));
    return keys.filter((k) => {
      const at = last.get(k);
      return at === undefined || Number.isNaN(at) || nowMs - at >= minGapMs;
    });
  },
  async markSent(keys, nowMs) {
    if (!keys.length) return;
    await ensureSchema();
    const iso = new Date(nowMs).toISOString();
    for (const key of keys) {
      await getSql()`
        INSERT INTO it_assistant.owner_reminder_state (item_key, last_sent_at) VALUES (${key}, ${iso})
        ON CONFLICT (item_key) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at
      `;
    }
  },
};
