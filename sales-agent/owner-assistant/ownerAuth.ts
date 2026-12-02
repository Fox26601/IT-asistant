import { config } from "../config/env.js";

type SenderLike = {
  from?: { id: number; is_bot?: boolean } | undefined;
  chat?: { id: number; type: string } | undefined;
};

/** Numeric-id allowlist only; usernames and display names never grant access. */
export function isOwnerTelegramId(
  id: number | string | undefined,
  allowlist: readonly string[] = config.ownerUserIds
): boolean {
  if (id === undefined || id === null) return false;
  const text = String(id);
  return /^[1-9][0-9]{0,14}$/.test(text) && allowlist.includes(text);
}

/** Owner assistant is reachable from a private chat with an allowlisted human only. */
export function isOwnerPrivateContext(
  ctx: SenderLike,
  allowlist: readonly string[] = config.ownerUserIds
): boolean {
  if (!ctx.from || ctx.from.is_bot) return false;
  if (!ctx.chat || ctx.chat.type !== "private") return false;
  if (ctx.chat.id !== ctx.from.id) return false;
  return isOwnerTelegramId(ctx.from.id, allowlist);
}
