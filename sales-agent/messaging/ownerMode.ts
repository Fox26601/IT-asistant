import { getMeta, setMeta } from "../shared/db/pg.js";

const CLIENT_MODE_KEY = "owner_client_mode";

export type IncomingRoute = "client" | "owner_notice" | "owner_dialogue";

export const OWNER_TEXT_NOTICE = [
  "Режим владельца: ассистент для владельца пока не включён, поэтому обычные сообщения я не обрабатываю как клиентский менеджер.",
  "/client — клиентский тест-режим, в нём я отвечаю как клиенту.",
  "/start — вернуться в режим владельца.",
].join("\n");

/**
 * Owner messages in a private chat reach the client dialogue only in explicit client test mode.
 * With the owner dialogue enabled they go to the separate read-only owner assistant instead of the notice.
 */
export function routeIncoming(input: {
  isOwner: boolean;
  isPrivate: boolean;
  clientMode: boolean;
  dialogueEnabled?: boolean;
}): IncomingRoute {
  if (input.isOwner && input.isPrivate && !input.clientMode) {
    return input.dialogueEnabled ? "owner_dialogue" : "owner_notice";
  }
  return "client";
}

export type OwnerModeStore = {
  isClient(): Promise<boolean>;
  setClient(on: boolean): Promise<void>;
};

/** Persisted in app_meta so the mode survives serverless cold starts; unreadable state means owner mode. */
export const metaOwnerModeStore: OwnerModeStore = {
  async isClient() {
    try {
      return (await getMeta(CLIENT_MODE_KEY)) === "1";
    } catch {
      return false;
    }
  },
  async setClient(on) {
    try {
      await setMeta(CLIENT_MODE_KEY, on ? "1" : "0");
    } catch (err) {
      console.warn("[ownerMode] could not persist mode", err);
    }
  },
};
