import assert from "node:assert/strict";
import { test } from "node:test";
import type { Update } from "grammy/types";
import { OWNER_TEXT_NOTICE, type OwnerModeStore } from "./ownerMode.js";
import { createClientBot } from "./telegram.js";

const OWNER_ID = 390914758;
const BUYER_ID = 555000111;

function harness(initialClientMode = false) {
  const turns: string[] = [];
  const starts: Array<string | undefined> = [];
  const apiCalls: Array<{ method: string; payload: any }> = [];
  let clientMode = initialClientMode;
  const ownerMode: OwnerModeStore = {
    isClient: async () => clientMode,
    setClient: async (on) => {
      clientMode = on;
    },
  };
  const bot = createClientBot({
    token: "123456:TEST",
    ownerUserId: String(OWNER_ID),
    ownerMode,
    clientTurn: async (_ctx, text) => {
      turns.push(text);
    },
    clientStart: async (_ctx, payload) => {
      starts.push(payload);
    },
  });
  bot.botInfo = {
    id: 123456,
    is_bot: true,
    first_name: "Bot",
    username: "test_bot",
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
    can_connect_to_business: false,
    has_main_web_app: false,
    has_topics_enabled: false,
    allows_users_to_create_topics: false,
  } as any;
  bot.api.config.use(async (_prev, method, payload) => {
    apiCalls.push({ method, payload });
    return { ok: true, result: true } as any;
  });
  let updateId = 1;
  const send = (
    fromId: number,
    message: Record<string, unknown>,
    chatType: "private" | "group" = "private"
  ) =>
    bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date: 0,
        chat: { id: fromId, type: chatType },
        from: { id: fromId, is_bot: false, first_name: "T" },
        ...message,
      },
    } as Update);
  const sent = () =>
    apiCalls.filter((c) => c.method === "sendMessage").map((c) => String(c.payload.text));
  return { turns, starts, apiCalls, send, sent, mode: () => clientMode };
}

const textMessage = (text: string) => ({ text });

test("owner free text in a private chat never reaches the client dialogue", async () => {
  const h = harness();
  await h.send(OWNER_ID, textMessage("отправь письмо от моего имени"));
  assert.deepEqual(h.turns, []);
  assert.deepEqual(h.starts, []);
  assert.deepEqual(h.sent(), [OWNER_TEXT_NOTICE]);
  assert.ok(!h.apiCalls.some((c) => c.method === "sendChatAction"));
});

test("owner photo and voice are not processed as client input", async () => {
  const h = harness();
  await h.send(OWNER_ID, { photo: [{ file_id: "p", file_unique_id: "p", width: 1, height: 1 }] });
  await h.send(OWNER_ID, { voice: { file_id: "v", file_unique_id: "v", duration: 1 } });
  assert.deepEqual(h.turns, []);
  assert.ok(!h.apiCalls.some((c) => c.method === "getFile"));
  assert.deepEqual(h.sent(), [OWNER_TEXT_NOTICE, OWNER_TEXT_NOTICE]);
});

test("non-owner text still goes to the client dialogue", async () => {
  const h = harness();
  await h.send(BUYER_ID, textMessage("хочу живую встречу"));
  assert.deepEqual(h.turns, ["хочу живую встречу"]);
  assert.deepEqual(h.sent(), []);
});

test("/client switches the owner to client test mode, /start switches back", async () => {
  const h = harness();
  await h.send(OWNER_ID, {
    text: "/client",
    entities: [{ type: "bot_command", offset: 0, length: 7 }],
  });
  assert.equal(h.mode(), true);
  assert.deepEqual(h.starts, [undefined]);

  await h.send(OWNER_ID, textMessage("что есть?"));
  assert.deepEqual(h.turns, ["что есть?"]);

  await h.send(OWNER_ID, {
    text: "/start",
    entities: [{ type: "bot_command", offset: 0, length: 6 }],
  });
  assert.equal(h.mode(), false);
  await h.send(OWNER_ID, textMessage("ещё вопрос"));
  assert.deepEqual(h.turns, ["что есть?"]);
});

test("owner text in a group chat is not treated as owner private chat", async () => {
  const h = harness();
  await h.send(OWNER_ID, textMessage("привет"), "group");
  assert.deepEqual(h.turns, ["привет"]);
});

test("non-owner /client does not touch owner mode", async () => {
  const h = harness();
  await h.send(BUYER_ID, {
    text: "/client",
    entities: [{ type: "bot_command", offset: 0, length: 7 }],
  });
  assert.equal(h.mode(), false);
  assert.deepEqual(h.starts, [undefined]);
});
