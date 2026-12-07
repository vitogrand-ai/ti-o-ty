import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { handleAvitoWebhook } from "../connectors/avito";
import { handleTelegramWebhook } from "../connectors/telegram";
import { pollVkOnce } from "../connectors/vk";
import { handleWazzupWebhook } from "../connectors/wazzup";
import { prisma } from "../db";
import { ingestIncoming } from "../lib/inbox";
import { authHeader, resetDb } from "../test/db";
import { inbox } from "./inbox";

describe.skipIf(!process.env.RUN_DB_TESTS)("Обе стороны переписки", () => {
  const app = new Hono().route("/inbox", inbox);
  const originalEnv = { ...process.env };
  let fetchSpy:
    | ReturnType<typeof spyOn<typeof globalThis, "fetch">>
    | undefined;
  let headers: Record<string, string>;
  function mockFetch(
    implementation: (...args: Parameters<typeof fetch>) => Promise<Response>,
  ) {
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(implementation, { preconnect: fetch.preconnect }),
    );
  }

  beforeEach(async () => {
    await resetDb(prisma);
    headers = await authHeader();
    process.env.WAZZUP_API_KEY = "synthetic-key";
    process.env.WAZZUP_CHANNEL_ID = "synthetic-channel";
    process.env.AVITO_USER_ID = "100";
    process.env.VK_GROUP_TOKEN = "synthetic-token";
    process.env.VK_GROUP_ID = "100";
  });
  afterEach(() => {
    fetchSpy?.mockRestore();
    fetchSpy = undefined;
    for (const key of [
      "WAZZUP_API_KEY",
      "WAZZUP_CHANNEL_ID",
      "AVITO_USER_ID",
      "VK_GROUP_TOKEN",
      "VK_GROUP_ID",
    ]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  });

  for (const [chatType, channel, externalId] of [
    ["whatsapp", "WHATSAPP", "79990000001"],
    ["telegram", "TELEGRAM", "wz:79990000001"],
    ["tgapi", "TELEGRAM", "wz:79990000001"],
    ["max", "MAX", "wz:synthetic-channel:79990000001"],
    ["instagram", "INSTAGRAM", "79990000001"],
  ] as const) {
    test(`${chatType}: входящее, ответ с телефона, повтор и вложение`, async () => {
      const convo = await prisma.conversation.create({
        data: { channel, externalId, closed: true },
      });
      const base = {
        channelId: "synthetic-channel",
        chatId: "79990000001",
        chatType,
      };
      await handleWazzupWebhook({
        messages: [{ ...base, messageId: "incoming", text: "Вопрос" }],
      });
      const answer = {
        ...base,
        messageId: "outgoing",
        text: "Ответ",
        isEcho: true,
        sentFromApp: true,
        type: "image",
        contentUri: "https://cdn.wazzup24.com/synthetic.jpg",
      };
      await handleWazzupWebhook({ messages: [answer] });
      await handleWazzupWebhook({ messages: [answer] });
      const rows = await prisma.message.findMany({
        where: { conversationId: convo.id },
        orderBy: { createdAt: "asc" },
      });
      expect(rows.map((m) => m.direction)).toEqual(["IN", "OUT"]);
      expect(rows[1].attachments).toEqual([
        { kind: "image", url: answer.contentUri },
      ]);
      const updated = await prisma.conversation.findUniqueOrThrow({
        where: { id: convo.id },
      });
      expect(updated.unread).toBe(1);
      expect(updated.lastDirection).toBe("OUT");
      expect(updated.closed).toBe(false);
    });
  }

  test("ответ с телефона не открывает архив и не создаёт сделку", async () => {
    const convo = await prisma.conversation.create({
      data: {
        channel: "WHATSAPP",
        externalId: "79990000002",
        closed: true,
        unread: 3,
      },
    });
    await handleWazzupWebhook({
      messages: [
        {
          chatType: "whatsapp",
          chatId: convo.externalId,
          channelId: "synthetic-channel",
          messageId: "phone",
          isEcho: true,
          text: "Ответ",
        },
      ],
    });
    expect(await prisma.deal.count()).toBe(0);
    const updated = await prisma.conversation.findUniqueOrThrow({
      where: { id: convo.id },
    });
    expect(updated.closed).toBe(true);
    expect(updated.unread).toBe(3);
  });

  for (const echoFirst of [true, false]) {
    test(`ответ из CRM без дубля: вебхук ${echoFirst ? "раньше" : "позже"} ответа API`, async () => {
      const convo = await prisma.conversation.create({
        data: { channel: "WHATSAPP", externalId: "79990000003" },
      });
      const echo = {
        messages: [
          {
            channelId: "synthetic-channel",
            chatId: convo.externalId,
            chatType: "whatsapp",
            messageId: "crm-answer",
            isEcho: true,
            text: "Ответ CRM",
          },
        ],
      };
      mockFetch(async () => {
        if (echoFirst) await handleWazzupWebhook(echo);
        return Response.json({ messageId: "crm-answer" });
      });
      const response = await app.request(
        `/inbox/conversations/${convo.id}/send`,
        {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ text: "Ответ CRM" }),
        },
      );
      expect(response.status).toBe(200);
      expect(
        ((await response.json()) as { delivered: boolean }).delivered,
      ).toBe(true);
      if (!echoFirst) await handleWazzupWebhook(echo);
      const rows = await prisma.message.findMany({
        where: { conversationId: convo.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        direction: "OUT",
        externalId: "crm-answer",
        author: "Тест",
        deliveryState: "SENT",
      });
    });
  }

  test("одновременные повторы не увеличивают непрочитанные", async () => {
    const convo = await prisma.conversation.create({
      data: { channel: "WHATSAPP", externalId: "79990000004" },
    });
    const input = {
      channel: "WHATSAPP" as const,
      externalId: convo.externalId,
      externalMessageId: "parallel",
      text: "Вопрос",
    };
    await Promise.all([
      ingestIncoming(input),
      ingestIncoming(input),
      ingestIncoming(input),
    ]);
    expect(await prisma.message.count()).toBe(1);
    expect(
      (await prisma.conversation.findUniqueOrThrow({ where: { id: convo.id } }))
        .unread,
    ).toBe(1);
  });

  test("старый ответ сохраняет время и не вытесняет последнее сообщение", async () => {
    const now = new Date();
    const before = new Date(now.getTime() - 86400000);
    const convo = await prisma.conversation.create({
      data: {
        channel: "WHATSAPP",
        externalId: "79990000005",
        lastMessageAt: now,
        lastMessageText: "Новое",
        lastDirection: "IN",
      },
    });
    await handleWazzupWebhook({
      messages: [
        {
          chatType: "whatsapp",
          chatId: convo.externalId,
          channelId: "synthetic-channel",
          messageId: "old-answer",
          isEcho: true,
          text: "Старый ответ",
          dateTime: before.toISOString(),
        },
      ],
    });
    expect((await prisma.message.findFirstOrThrow()).createdAt).toEqual(before);
    const updated = await prisma.conversation.findUniqueOrThrow({
      where: { id: convo.id },
    });
    expect(updated.lastMessageAt).toEqual(now);
    expect(updated.lastMessageText).toBe("Новое");
    expect(updated.lastDirection).toBe("IN");
  });

  test("Telegram Business сохраняет ответ владельца и исправление", async () => {
    const convo = await prisma.conversation.create({
      data: { channel: "TELEGRAM", externalId: "42", closed: true },
    });
    const message = {
      chat: { id: 42, type: "private" },
      from: { id: 7 },
      message_id: 1,
      text: "Ответ",
    };
    await handleTelegramWebhook({ business_message: message });
    await handleTelegramWebhook({
      edited_business_message: { ...message, text: "Исправлено" },
    });
    const rows = await prisma.message.findMany({
      where: { conversationId: convo.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "OUT", text: "Исправлено" });
    expect(
      (await prisma.conversation.findUniqueOrThrow({ where: { id: convo.id } }))
        .unread,
    ).toBe(0);
  });

  test("Авито сохраняет исходящий вебхук без дубля", async () => {
    const convo = await prisma.conversation.create({
      data: { channel: "AVITO", externalId: "synthetic-chat" },
    });
    const body = {
      payload: {
        value: {
          chat_id: convo.externalId,
          author_id: 100,
          id: "avito-out",
          content: { text: "Ответ" },
        },
      },
    };
    await handleAvitoWebhook(body);
    await handleAvitoWebhook(body);
    const rows = await prisma.message.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].direction).toBe("OUT");
  });

  test("ВКонтакте читает отвеченный диалог и сохраняет обе стороны", async () => {
    const convo = await prisma.conversation.create({
      data: { channel: "VK", externalId: "42" },
    });
    mockFetch(async (url, init) => {
      const method = String(url).split("/").at(-1);
      if (method === "messages.getConversations") {
        expect((init?.body as URLSearchParams | undefined)?.get("filter")).toBe(
          "all",
        );
        return Response.json({
          response: {
            items: [
              { last_message: { peer_id: 42, out: 1, id: 2 } },
              {
                last_message: {
                  peer_id: 999,
                  out: 1,
                  id: 3,
                  date: Math.floor(Date.now() / 1000) - 10 * 86400,
                },
              },
            ],
          },
        });
      }
      if (method === "messages.getHistory") {
        expect(
          (init?.body as URLSearchParams | undefined)?.get("peer_id"),
        ).toBe("42");
        return Response.json({
          response: {
            items: [
              { id: 2, out: 1, from_id: -100, text: "Ответ" },
              { id: 1, out: 0, from_id: 42, text: "Вопрос" },
            ],
          },
        });
      }
      if (method === "users.get")
        return Response.json({
          response: [{ id: 42, first_name: "Клиент" }],
        });
      throw new Error("Неожиданный сетевой запрос");
    });
    await pollVkOnce();
    await pollVkOnce();
    const rows = await prisma.message.findMany({
      where: { conversationId: convo.id },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((m) => m.direction)).toEqual(["IN", "OUT"]);
    const updated = await prisma.conversation.findUniqueOrThrow({
      where: { id: convo.id },
    });
    expect(updated.unread).toBe(1);
    expect(updated.contactName).toBe("Клиент");
    expect(await prisma.conversation.count({ where: { channel: "VK" } })).toBe(
      1,
    );
  });
});
