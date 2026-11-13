import { expect, test, spyOn } from "bun:test";
import { handleTelegramWebhook } from "./telegram";
import { prisma } from "../db";

test("обычное сообщение рабочей группы не попадает в клиентский инбокс", async () => {
  const lookup = spyOn(prisma.conversation, "findUnique").mockRejectedValue(
    new Error("Нельзя создавать клиентский диалог"),
  );
  try {
    expect(
      await handleTelegramWebhook({
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: -1001234567890, type: "supergroup" },
          text: "Изделие готово",
        },
      }),
    ).toBe(1);
    expect(lookup).not.toHaveBeenCalled();
  } finally {
    lookup.mockRestore();
  }
});
test("команда /chatid отвечает в той же группе", async () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "qa-only-token";
  const requests: Record<string, unknown>[] = [];
  const network = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (
        _url: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        requests.push(JSON.parse(String(init?.body)));
        return Response.json({ ok: true, result: {} });
      },
      { preconnect: fetch.preconnect },
    ),
  );
  try {
    expect(
      await handleTelegramWebhook({
        update_id: 2,
        message: {
          message_id: 2,
          chat: { id: -1001234567890, type: "supergroup" },
          text: "/chatid@ti_o_ty_bot",
        },
      }),
    ).toBe(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].chat_id).toBe("-1001234567890");
    expect(String(requests[0].text)).toContain("-1001234567890");
  } finally {
    network.mockRestore();
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});
