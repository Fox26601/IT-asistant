import { InlineKeyboard } from "grammy";
import type { IntakePauseStatus } from "./ownerApi.js";

export type PauseTarget = "bookings" | "customs" | "both";

export type PauseActionSpec = {
  target: PauseTarget;
  paused: boolean;
  ttlMinutes: number;
  reason?: string;
};

const TARGET_LABEL_RU: Record<PauseTarget, string> = {
  bookings: "брони",
  customs: "кастомы",
  both: "брони и кастомы",
};

export function targetLabelRu(target: PauseTarget): string {
  return TARGET_LABEL_RU[target];
}

export function buildPauseMenuKeyboard(status: IntakePauseStatus): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("⏸ Брони 6ч", "op:b:360")
    .text("⏸ Брони 24ч", "op:b:1440")
    .text("⏸ Брони 72ч", "op:b:4320")
    .text("⏸ Брони ∞", "op:b:0")
    .row()
    .text("⏸ Кастомы 6ч", "op:c:360")
    .text("⏸ Кастомы 24ч", "op:c:1440")
    .text("⏸ Кастомы 72ч", "op:c:4320")
    .text("⏸ Кастомы ∞", "op:c:0")
    .row()
    .text("⏸ Всё 24ч", "op:a:1440")
    .text("⏸ Всё ∞", "op:a:0");

  if (status.bookings.paused || status.customs.paused) {
    kb.row();
    if (status.bookings.paused && status.customs.paused) {
      kb.text("▶️ Возобновить всё", "op:r:a");
    }
    if (status.bookings.paused) {
      kb.text("▶️ Брони", "op:r:b");
    }
    if (status.customs.paused) {
      kb.text("▶️ Кастомы", "op:r:c");
    }
  }
  return kb;
}

/** Parses compact callback_data like `op:b:1440` or `op:r:a`. */
export function parsePauseCallback(data: string): PauseActionSpec | null {
  const parts = data.trim().split(":");
  if (parts.length !== 3 || parts[0] !== "op") return null;
  const [, modeOrTarget, third] = parts;

  if (modeOrTarget === "r") {
    const target = decodeTargetCode(third);
    if (!target) return null;
    return { target, paused: false, ttlMinutes: 0 };
  }

  const target = decodeTargetCode(modeOrTarget);
  if (!target) return null;
  if (!/^\d+$/.test(third)) return null;
  const ttlMinutes = Number(third);
  if (!Number.isFinite(ttlMinutes) || ttlMinutes < 0 || ttlMinutes > 43200) {
    return null;
  }
  return { target, paused: true, ttlMinutes };
}

function decodeTargetCode(code: string): PauseTarget | null {
  switch (code) {
    case "b":
      return "bookings";
    case "c":
      return "customs";
    case "a":
      return "both";
    default:
      return null;
  }
}

/**
 * Parses `/pause [bookings|customs|both] [6h|24h|72h|manual|off|resume] [reason...]`.
 * Empty args → "status". Unrecognized args → "invalid".
 */
export function parsePauseArgs(rawArgs: string): PauseActionSpec | "status" | "invalid" {
  const trimmed = rawArgs.trim();
  if (!trimmed) return "status";
  const tokens = trimmed.split(/\s+/);
  const first = tokens[0].toLowerCase();

  if (first === "resume" || first === "off") {
    const targetRaw = tokens[1]?.toLowerCase() || "both";
    const target = parseTargetWord(targetRaw);
    if (!target) return "invalid";
    return { target, paused: false, ttlMinutes: 0 };
  }

  const target = parseTargetWord(first);
  if (!target) return "invalid";
  const durRaw = (tokens[1] || "24h").toLowerCase();
  if (durRaw === "resume" || durRaw === "off") {
    return { target, paused: false, ttlMinutes: 0 };
  }

  let ttlMinutes: number;
  if (durRaw === "manual" || durRaw === "0" || durRaw === "inf" || durRaw === "∞") {
    ttlMinutes = 0;
  } else {
    const m = /^(\d{1,3})(h|m)?$/.exec(durRaw);
    if (!m) return "invalid";
    const n = Number(m[1]);
    const unit = m[2] || "h";
    ttlMinutes = unit === "m" ? n : n * 60;
    if (ttlMinutes <= 0 || ttlMinutes > 43200) return "invalid";
  }

  const reason = tokens.slice(2).join(" ").trim().slice(0, 200);
  return {
    target,
    paused: true,
    ttlMinutes,
    ...(reason ? { reason } : {}),
  };
}

function parseTargetWord(word: string): PauseTarget | null {
  switch (word) {
    case "bookings":
    case "booking":
    case "брони":
      return "bookings";
    case "customs":
    case "custom":
    case "кастомы":
      return "customs";
    case "both":
    case "all":
    case "все":
    case "всё":
      return "both";
    default:
      return null;
  }
}

export function formatPausePreview(spec: PauseActionSpec): string {
  const label = targetLabelRu(spec.target);
  if (!spec.paused) {
    return `▶️ Возобновить приём (${label})?`;
  }
  const ttlText =
    spec.ttlMinutes > 0
      ? spec.ttlMinutes % 60 === 0
        ? `на ${spec.ttlMinutes / 60} ч`
        : `на ${spec.ttlMinutes} мин`
      : "вручную (без таймера)";
  return [
    `⏸ Поставить на паузу (${label}) ${ttlText}?`,
    spec.reason ? `Причина: ${spec.reason}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
