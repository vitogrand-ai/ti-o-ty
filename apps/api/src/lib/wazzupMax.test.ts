import { describe, expect, test } from "bun:test";
import { parseWazzupMaxTarget, wazzupMaxIncoming } from "./wazzupMax";

describe("MAX через Wazzup", () => {
  const incoming = {
    channelId: "channel-1",
    chatId: "client-42",
    messageId: "message-1",
    text: "Подскажите статус заказа",
    contact: { name: "Клиент", phone: "+7 (900) 123-45-67" },
  };

  test("входящее сохраняет MAX, телефон клиента и ключ защиты от дублей", () => {
    expect(wazzupMaxIncoming(incoming)).toEqual({
      channel: "MAX",
      externalId: "wz:channel-1:client-42",
      contactName: "Клиент",
      contactHandle: "+79001234567",
      text: incoming.text,
      externalMessageId: "message-1",
    });
  });

  test("ответ возвращается через исходный рабочий номер", () => {
    for (const channelId of ["channel-1", "channel-2"]) {
      const message = wazzupMaxIncoming({ ...incoming, channelId });
      expect(parseWazzupMaxTarget(message.externalId)).toEqual({
        channelId,
        chatId: incoming.chatId,
      });
    }
    expect(wazzupMaxIncoming(incoming).externalId).not.toBe(
      wazzupMaxIncoming({ ...incoming, channelId: "channel-2" }).externalId,
    );
  });

  test("чат бота не направляется в Wazzup", () => {
    expect(parseWazzupMaxTarget("123456")).toBeNull();
  });

  test("повреждённый адрес не отправляет сообщение через другой канал", () => {
    for (const id of ["wz:", "wz:channel-1", "wz::client-42", "wz:channel-1:"])
      expect(() => parseWazzupMaxTarget(id)).toThrow();
    expect(() => wazzupMaxIncoming({ ...incoming, channelId: "" })).toThrow();
    expect(() => wazzupMaxIncoming({ ...incoming, messageId: "" })).toThrow();
  });

  test("вложение без подписи остаётся видимым в истории", () => {
    const message = wazzupMaxIncoming({
      ...incoming,
      text: undefined,
      type: "image",
      contact: { username: "@client" },
    });
    expect(message.text).toBe("[image]");
    expect(message.contactHandle).toBe("@client");
  });
});
