import { afterEach, expect, spyOn, test } from "bun:test";
import { maxConfigured, sendMax } from "./max";

const originalKey = process.env.WAZZUP_API_KEY;
const originalToken = process.env.MAX_BOT_TOKEN;
const originalApi = process.env.MAX_API_URL;
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;

afterEach(() => {
  fetchSpy?.mockRestore();
  for (const [key, value] of Object.entries({
    WAZZUP_API_KEY: originalKey,
    MAX_BOT_TOKEN: originalToken,
    MAX_API_URL: originalApi,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("MAX рабочего номера отвечает через исходный канал Wazzup без токена бота", async () => {
  process.env.WAZZUP_API_KEY = "test-key";
  delete process.env.MAX_BOT_TOKEN;
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ messageId: "accepted" })),
  );

  expect(maxConfigured()).toBe(true);
  expect(await sendMax("wz:channel-2:client-42", "Заказ готов")).toEqual({
    externalId: "accepted",
  });

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const [url, init] = fetchSpy.mock.calls[0];
  expect(url).toBe("https://api.wazzup24.com/v3/message");
  expect(JSON.parse(String(init?.body))).toEqual({
    channelId: "channel-2",
    chatType: "max",
    chatId: "client-42",
    text: "Заказ готов",
  });
});

test("обычный чат бота MAX сохраняет отправку через Bot API", async () => {
  process.env.MAX_BOT_TOKEN = "test-token";
  process.env.MAX_API_URL = "https://platform-api2.max.ru";
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ message: { body: { mid: "bot-answer" } } }),
  );

  expect(await sendMax("123456", "Заказ готов")).toEqual({
    externalId: "bot-answer",
  });

  const [url, init] = fetchSpy.mock.calls[0];
  expect(url).toBe("https://platform-api2.max.ru/messages?chat_id=123456");
  expect(init?.headers).toMatchObject({ Authorization: "test-token" });
});

test("ошибка Wazzup не маскируется успешной отправкой", async () => {
  process.env.WAZZUP_API_KEY = "test-key";
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response('{"error":"CHANNEL_NOT_PAID"}', { status: 400 }),
  );
  await expect(
    sendMax("wz:channel-2:client-42", "Заказ готов"),
  ).rejects.toThrow("CHANNEL_NOT_PAID");
});
