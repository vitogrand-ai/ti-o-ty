import { afterEach, expect, spyOn, test } from "bun:test";
import { checkTelegramConnection } from "./telegram";
import { messengerHealth } from "../lib/messengerHealth";
import { checkMessengers } from "./monitor";
import { handleWazzupWebhook } from "./wazzup";

const keys = [
  "WAZZUP_API_KEY",
  "PUBLIC_API_URL",
  "INBOX_WEBHOOK_SECRET",
  "TELEGRAM_BOT_TOKEN",
  "MAX_BOT_TOKEN",
  "WAZZUP_CHANNEL_ID",
  "WAZZUP_TG_CHANNEL_ID",
  "WAZZUP_MAX_CHANNEL_ID",
  "TELEGRAM_INTAKE",
];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
afterEach(() => {
  fetchSpy?.mockRestore();
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

function setup(states: string[], brokenHook = false) {
  for (const key of keys) delete process.env[key];
  process.env.WAZZUP_API_KEY = "test";
  process.env.PUBLIC_API_URL = "https://crm.example";
  process.env.INBOX_WEBHOOK_SECRET = "secret";
  let repaired = !brokenHook;
  const requests: string[] = [];
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        const url = String(input);
        requests.push(`${init?.method ?? "GET"} ${url}`);
        if (url.endsWith("/channels"))
          return Response.json(
            states.map((state, index) => ({
              channelId: `channel-${index}`,
              state,
              transport: ["whatsapp", "tgapi", "max"][index],
            })),
          );
        if (url.endsWith("/webhooks")) {
          if (init?.method === "PATCH") {
            repaired = true;
            return new Response("OK");
          }
          return Response.json({
            webhooksUri: repaired
              ? "https://crm.example/api/inbox/wazzup?secret=secret"
              : "https://old.example",
            subscriptions: {
              messagesAndStatuses: repaired,
              channelsUpdates: repaired,
            },
          });
        }
        throw new Error("Проверка не должна отправлять сообщения");
      },
      { preconnect: fetch.preconnect },
    ),
  );
  return requests;
}

test("наличие ключа не скрывает неоплату и потерянную авторизацию", async () => {
  setup(["qridle", "notEnoughMoney", "active"]);
  await checkMessengers();
  expect(messengerHealth("WHATSAPP")?.status).toBe("error");
  expect(messengerHealth("TELEGRAM")?.action).toContain("оплату");
  expect(messengerHealth("MAX")?.status).toBe("ok");
});

test("проверка восстанавливает адрес доставки и подписку на статусы", async () => {
  const requests = setup(["active", "active", "active"], true);
  await Promise.all([checkMessengers(), checkMessengers()]);
  expect(
    requests.filter((request) => request.startsWith("PATCH")),
  ).toHaveLength(1);
  expect(messengerHealth("WHATSAPP")?.status).toBe("ok");
  expect(requests.some((request) => request.includes("/message"))).toBe(false);
});

test("таймаут провайдера приводит к видимому сбою", async () => {
  setup(["active", "active", "active"]);
  fetchSpy!.mockRejectedValue(new Error("timeout"));
  await checkMessengers();
  expect(messengerHealth("MAX")?.status).toBe("error");
});

test("проверка обнаруживает выключенное право ответа бизнес-бота", async () => {
  setup(["active", "active", "active"]);
  process.env.TELEGRAM_BOT_TOKEN = "test-bot";
  fetchSpy!.mockResolvedValue(
    Response.json({
      ok: true,
      result: {
        id: "connection",
        is_enabled: true,
        rights: { can_reply: false },
      },
    }),
  );
  await expect(checkTelegramConnection("connection")).rejects.toThrow(
    "выключено право ответа",
  );
});

test("повторная проверка не создаёт ложные переходы состояния", async () => {
  setup(["active", "active", "active"]);
  await checkMessengers();
  const info = spyOn(console, "log").mockImplementation(() => {});
  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    await checkMessengers();
    expect(info).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  } finally {
    info.mockRestore();
    errors.mockRestore();
  }
});

test("журнал хранит смену авторизации без QR-кода и текста переписки", async () => {
  const output = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(
      await handleWazzupWebhook({
        channelsUpdates: [
          {
            channelId: "channel-1",
            state: "qridle",
            timestamp: 123,
            qr: "secret-qr",
          },
        ],
      }),
    ).toBe(0);
    const entry = String(output.mock.calls[0]?.[0]);
    expect(JSON.parse(entry)).toMatchObject({
      event: "wazzupChannelStateChanged",
      state: "qridle",
      channelId: "channel-1",
      providerTimestamp: 123,
    });
    expect(entry).not.toContain("secret-qr");
  } finally {
    output.mockRestore();
  }
});
