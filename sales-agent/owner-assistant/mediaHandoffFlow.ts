import type { Context } from "grammy";
import { InlineKeyboard } from "grammy";
import { redactSecrets } from "../shared/security/redact.js";
import { isOwnerPrivateContext } from "./ownerAuth.js";
import {
  executeOwnerAction,
  fetchCreatorDetail,
  issueOwnerAction,
  ownerApiErrorText,
  stepOwnerAction,
  uploadCreatorMedia,
  type CreatorMediaUploadKind,
} from "./ownerApi.js";
import {
  MEDIA_HANDOFF_CB,
  clearMediaHandoff,
  getMediaHandoff,
  isMediaHandoffCallback,
  markMediaHandoffPendingAccept,
  mediaHandoffKindLabel,
  type MediaHandoffSession,
} from "./mediaHandoff.js";

export type MediaHandoffFlowDeps = {
  botToken: string;
  assistantEnabled: boolean;
  fetchImpl?: typeof fetch;
};

function uploadKind(session: MediaHandoffSession): CreatorMediaUploadKind {
  return session.kind === "banner" ? "banner" : session.kind === "avatar" ? "avatar" : "card_pool";
}

function applyActionForKind(session: MediaHandoffSession): {
  action: string;
  payload: Record<string, unknown>;
} {
  const key = session.storageKey || "";
  if (session.kind === "banner") {
    return { action: "creator.media.set_banner", payload: { storage_key: key } };
  }
  // Pool append uses set_avatar mode=append (HF rejects set_card_pool.append_key).
  if (session.kind === "avatar") {
    return {
      action: "creator.media.set_avatar",
      payload: { storage_key: key, mode: "replace" },
    };
  }
  return {
    action: "creator.media.set_avatar",
    payload: { storage_key: key, mode: "append" },
  };
}

async function downloadTelegramFile(
  botToken: string,
  fileId: string,
  fetchImpl: typeof fetch
): Promise<{ bytes: Buffer; filename: string; contentType: string }> {
  const metaRes = await fetchImpl(`https://api.telegram.org/bot${botToken}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!metaRes.ok) throw new Error("getFile failed");
  const meta = (await metaRes.json()) as { ok?: boolean; result?: { file_path?: string } };
  const path = meta.result?.file_path;
  if (!path) throw new Error("missing file_path");
  const fileRes = await fetchImpl(`https://api.telegram.org/file/bot${botToken}/${path}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!fileRes.ok) throw new Error("download failed");
  const bytes = Buffer.from(await fileRes.arrayBuffer());
  const ext = path.split(".").pop() || "jpg";
  const contentType = fileRes.headers.get("content-type") || "image/jpeg";
  return { bytes, filename: `tg-photo.${ext}`, contentType };
}

/** Returns true when an active media handoff consumed the owner photo. */
export async function handleMediaHandoffPhoto(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: MediaHandoffFlowDeps
): Promise<boolean> {
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) return false;
  const ownerId = String(ctx.from!.id);
  const session = getMediaHandoff(ownerId);
  if (!session || session.phase !== "awaiting_photo") return false;

  const photos = ctx.message?.photo;
  if (!photos?.length) {
    await ctx.reply("Нужно именно фото (не файл-документ). Или нажми «Отмена загрузки».");
    return true;
  }
  if (!deps.assistantEnabled) {
    clearMediaHandoff(ownerId);
    await ctx.reply("Запись выключена (OWNER_ASSISTANT_ENABLED=false). Загрузка отменена.");
    return true;
  }

  const best = photos[photos.length - 1];
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    await ctx.reply("Загружаю фото на сайт…");
    const file = await downloadTelegramFile(deps.botToken, best.file_id, fetchImpl);
    const uploaded = await uploadCreatorMedia(
      ownerId,
      session.creatorId,
      {
        kind: uploadKind(session),
        bytes: file.bytes,
        filename: file.filename,
        contentType: file.contentType,
      },
      { fetchImpl }
    );
    markMediaHandoffPendingAccept(ownerId, {
      fileId: best.file_id,
      storageKey: uploaded.storage_key,
    });
    const label = mediaHandoffKindLabel(session.kind);
    const kb = new InlineKeyboard()
      .text("✅ Принять", MEDIA_HANDOFF_CB.accept)
      .text("Отмена", MEDIA_HANDOFF_CB.reject);
    const appendHint =
      session.kind === "card_pool"
        ? "Фото добавится в пул (до 5) — существующие останутся."
        : session.kind === "banner"
          ? "Баннер будет заменён."
          : "Аватар будет заменён.";
    await ctx.reply(
      [
        `Принять ${label} для @${session.slug}?`,
        appendHint,
        uploaded.url ? `Превью: ${uploaded.url}` : `key: …${uploaded.storage_key.slice(-8)}`,
      ].join("\n"),
      { reply_markup: kb }
    );
  } catch (err) {
    console.warn("[mediaHandoff] upload failed", redactSecrets(err));
    await ctx.reply(`Не удалось загрузить фото: ${ownerApiErrorText(err)}`);
  }
  return true;
}

/** Returns true when callback was a media-handoff control. */
export async function handleMediaHandoffCallback(
  ctx: Context,
  ownerAllowlist: readonly string[],
  deps: MediaHandoffFlowDeps
): Promise<boolean> {
  const data = ctx.callbackQuery?.data?.trim() ?? "";
  if (!isMediaHandoffCallback(data)) return false;
  if (!isOwnerPrivateContext(ctx, ownerAllowlist)) {
    try {
      await ctx.answerCallbackQuery();
    } catch {
      /* ignore */
    }
    return true;
  }
  const ownerId = String(ctx.from!.id);
  const session = getMediaHandoff(ownerId);

  try {
    if (data === MEDIA_HANDOFF_CB.cancel || data === MEDIA_HANDOFF_CB.reject) {
      clearMediaHandoff(ownerId);
      await ctx.answerCallbackQuery({ text: "Отменено" });
      try {
        await ctx.editMessageText("Загрузка медиа отменена.");
      } catch {
        await ctx.reply("Загрузка медиа отменена.");
      }
      return true;
    }

    if (!session || session.phase !== "awaiting_accept" || !session.storageKey) {
      clearMediaHandoff(ownerId);
      await ctx.answerCallbackQuery({ text: "Сессия истекла", show_alert: true });
      return true;
    }
    if (!deps.assistantEnabled) {
      clearMediaHandoff(ownerId);
      await ctx.answerCallbackQuery({ text: "Запись выключена", show_alert: true });
      return true;
    }

    await ctx.answerCallbackQuery({ text: "Сохраняю…" });
    let expectedVersion = session.expectedVersion;
    try {
      const detail = await fetchCreatorDetail(ownerId, session.creatorId);
      expectedVersion = Number(detail.version) || expectedVersion;
    } catch {
      /* use handoff version */
    }
    const { action, payload } = applyActionForKind(session);
    const issued = await issueOwnerAction(ownerId, {
      action,
      object_type: "creator_profile",
      object_id: session.creatorId,
      payload: { ...payload, expected_version: expectedVersion },
    });
    const stepped = await stepOwnerAction(ownerId, issued.token);
    if (stepped.needs_confirm && stepped.confirm_token) {
      await executeOwnerAction(ownerId, stepped.confirm_token);
    } else if (!stepped.executed) {
      throw new Error("unexpected step result");
    }
    clearMediaHandoff(ownerId);
    try {
      await ctx.editMessageText(`✅ Медиа @${session.slug} обновлено.`);
    } catch {
      await ctx.reply(`✅ Медиа @${session.slug} обновлено.`);
    }
  } catch (err) {
    console.warn("[mediaHandoff] confirm failed", redactSecrets(err));
    clearMediaHandoff(ownerId);
    try {
      await ctx.answerCallbackQuery({ text: "Ошибка", show_alert: true });
    } catch {
      /* ignore */
    }
    await ctx.reply(`Не удалось сохранить медиа: ${ownerApiErrorText(err)}`);
  }
  return true;
}
