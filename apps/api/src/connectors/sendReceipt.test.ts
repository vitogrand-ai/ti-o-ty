import { afterEach, expect, spyOn, test } from "bun:test";
import { sendAvito } from "./avito";
import { sendTelegram } from "./telegram";
import { sendVk } from "./vk";
import { sendWazzup, sendWazzupInstagram } from "./wazzup";

const previous = { ...process.env };
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
function mockFetch(
  implementation: (...args: Parameters<typeof fetch>) => Promise<Response>,
) {
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(implementation, { preconnect: fetch.preconnect }),
  );
}
afterEach(() => {
  fetchSpy?.mockRestore();
  for (const key of [
    "WAZZUP_API_KEY",
    "WAZZUP_CHANNEL_ID",
    "WAZZUP_IG_CHANNEL_ID",
    "WAZZUP_TG_CHANNEL_ID",
    "VK_GROUP_TOKEN",
    "AVITO_USER_ID",
    "AVITO_CLIENT_ID",
    "AVITO_CLIENT_SECRET",
  ]) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

test("все маршруты Wazzup возвращают id для устранения дублей", async () => {
  process.env.WAZZUP_API_KEY = "synthetic-key";
  process.env.WAZZUP_CHANNEL_ID = "synthetic-wa";
  process.env.WAZZUP_IG_CHANNEL_ID = "synthetic-ig";
  process.env.WAZZUP_TG_CHANNEL_ID = "synthetic-tg";
  mockFetch(async () => Response.json({ messageId: "synthetic-id" }));
  for (const send of [sendWazzup, sendWazzupInstagram]) {
    expect(await send("79990000001", "Ответ")).toEqual({
      externalId: "synthetic-id",
    });
  }
  expect(await sendTelegram("wz:42", "Ответ")).toEqual({
    externalId: "synthetic-id",
  });
});

test("ВКонтакте возвращает id отправленного сообщения", async () => {
  process.env.VK_GROUP_TOKEN = "synthetic-key";
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ response: 123 }),
  );
  expect(await sendVk("42", "Ответ")).toEqual({ externalId: "123" });
});

test("Авито возвращает id отправленного сообщения", async () => {
  process.env.AVITO_USER_ID = "100";
  process.env.AVITO_CLIENT_ID = "synthetic-id";
  process.env.AVITO_CLIENT_SECRET = "synthetic-secret";
  mockFetch(async (url) => {
    if (String(url).endsWith("/token"))
      return Response.json({ access_token: "synthetic-token", expires_in: 60 });
    return Response.json({ id: "synthetic-answer" });
  });
  expect(await sendAvito("42", "Ответ")).toEqual({
    externalId: "synthetic-answer",
  });
});
