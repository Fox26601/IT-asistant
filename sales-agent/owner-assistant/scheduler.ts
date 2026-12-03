import type { OwnerDigest, OwnerStuckReport } from "./ownerApi.js";
import { formatDigest, formatStuck, stuckItemKey } from "./digestFormat.js";
import type { ReminderStore } from "./stores.js";

export type LocalClock = { date: string; hour: number; weekday: string };

export function localClock(now: Date, timeZone: string): LocalClock {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    weekday: get("weekday"),
  };
}

/** The cron fires twice a day (UTC) to cover DST; only the local-morning window sends, once per local date. */
export function planDigests(input: {
  now: Date;
  timeZone: string;
  targetHour: number;
  lastDailyDate: string;
  lastWeeklyDate: string;
}): { daily: boolean; weekly: boolean; date: string } {
  const clock = localClock(input.now, input.timeZone);
  const inWindow = clock.hour >= input.targetHour && clock.hour < input.targetHour + 3;
  return {
    date: clock.date,
    daily: inWindow && input.lastDailyDate !== clock.date,
    weekly: inWindow && clock.weekday === "Mon" && input.lastWeeklyDate !== clock.date,
  };
}

export type DigestRunDeps = {
  now: Date;
  timeZone: string;
  targetHour: number;
  ownerTelegramId: string;
  getMeta: (key: string) => Promise<string>;
  setMeta: (key: string, value: string) => Promise<void>;
  fetchDigest: (id: string, period: "daily" | "weekly") => Promise<OwnerDigest>;
  /** Optional support inbox line appended to the daily digest; failures never block the digest. */
  fetchSupportLine?: (id: string) => Promise<string>;
  send: (text: string) => Promise<"sent" | "failed">;
};

export const DIGEST_META_DAILY = "owner_digest_daily_date";
export const DIGEST_META_WEEKLY = "owner_digest_weekly_date";

export async function runDigestCron(
  deps: DigestRunDeps
): Promise<{ daily: boolean; weekly: boolean; skipped?: string }> {
  if (!deps.ownerTelegramId) return { daily: false, weekly: false, skipped: "no_owner" };
  const plan = planDigests({
    now: deps.now,
    timeZone: deps.timeZone,
    targetHour: deps.targetHour,
    lastDailyDate: await deps.getMeta(DIGEST_META_DAILY),
    lastWeeklyDate: await deps.getMeta(DIGEST_META_WEEKLY),
  });
  const done = { daily: false, weekly: false };
  if (plan.daily) {
    let text = formatDigest(await deps.fetchDigest(deps.ownerTelegramId, "daily"));
    if (deps.fetchSupportLine) {
      try {
        const line = await deps.fetchSupportLine(deps.ownerTelegramId);
        if (line) text = `${text}\n\n${line}`;
      } catch {
        /* support block is optional */
      }
    }
    if ((await deps.send(text)) === "sent") {
      await deps.setMeta(DIGEST_META_DAILY, plan.date);
      done.daily = true;
    }
  }
  if (plan.weekly) {
    const text = formatDigest(await deps.fetchDigest(deps.ownerTelegramId, "weekly"));
    if ((await deps.send(text)) === "sent") {
      await deps.setMeta(DIGEST_META_WEEKLY, plan.date);
      done.weekly = true;
    }
  }
  return done;
}

export type StuckRunDeps = {
  nowMs: number;
  remindGapMs: number;
  ownerTelegramId: string;
  fetchStuck: (id: string, limit: number) => Promise<OwnerStuckReport>;
  reminders: ReminderStore;
  send: (text: string) => Promise<"sent" | "failed">;
};

/** Reminds about each stuck item at most once per gap; nothing is sent when every item was reminded recently. */
export async function runStuckCron(deps: StuckRunDeps): Promise<{ reminded: number; skipped?: string }> {
  if (!deps.ownerTelegramId) return { reminded: 0, skipped: "no_owner" };
  const report = await deps.fetchStuck(deps.ownerTelegramId, 50);
  const keyed = report.items.map((it) => ({ it, key: stuckItemKey(it) }));
  const due = new Set(
    await deps.reminders.dueKeys(
      keyed.map((k) => k.key),
      deps.remindGapMs,
      deps.nowMs
    )
  );
  const items = keyed.filter((k) => due.has(k.key)).map((k) => k.it);
  if (!items.length) return { reminded: 0 };
  const text = formatStuck(report, items);
  if ((await deps.send(text)) !== "sent") return { reminded: 0, skipped: "send_failed" };
  await deps.reminders.markSent(
    items.map((it) => stuckItemKey(it)),
    deps.nowMs
  );
  return { reminded: items.length };
}
