import { describe, expect, it } from "bun:test";
import { NOTIFY_DEFAULTS, inQuietHours, renderTemplate } from "@crmbase/shared";
import {
  buildNotifyText,
  canSendNow,
  needsPickupReminder,
  notifyVars,
  pickChannel,
} from "./notifyRules";

const company = {
  name: "Ти-О-Ту",
  phone: "+79110000000",
  reviewLink: "https://yandex.ru/maps/org/tioty",
  publicUrl: "https://tiocrm.ru",
};

const deal = {
  number: 123,
  amount: 4500,
  paid: 1500,
  itemName: "Кроссовки Nike",
  readyAt: new Date("2026-09-12T00:00:00Z"),
  publicToken: "abc123",
};

describe("выбор канала уведомления", () => {
  const order = ["TELEGRAM", "WHATSAPP", "VK", "SMS"];

  it("пишет туда, откуда клиент обращался", () => {
    const hit = pickChannel({
      conversations: [
        {
          channel: "VK",
          externalId: "vk-1",
          lastMessageAt: new Date("2026-09-01"),
        },
        {
          channel: "TELEGRAM",
          externalId: "tg-9",
          lastMessageAt: new Date("2026-08-01"),
        },
      ],
      order,
      phone: "79110000000",
      smsEnabled: true,
    });
    // Telegram выше в порядке, хотя переписка в нём старее
    expect(hit).toEqual({ channel: "TELEGRAM", target: "tg-9", sms: false });
  });

  it("из нескольких диалогов канала берёт свежий", () => {
    const hit = pickChannel({
      conversations: [
        {
          channel: "VK",
          externalId: "старый",
          lastMessageAt: new Date("2026-01-01"),
        },
        {
          channel: "VK",
          externalId: "свежий",
          lastMessageAt: new Date("2026-09-01"),
        },
      ],
      order: ["VK"],
      phone: null,
      smsEnabled: false,
    });
    expect(hit?.target).toBe("свежий");
  });

  it("каналы без ответа пропускает: в форму сайта не напишешь", () => {
    const hit = pickChannel({
      conversations: [
        { channel: "WEB", externalId: "form-1", lastMessageAt: new Date() },
        { channel: "CALL", externalId: "+7911", lastMessageAt: new Date() },
      ],
      order: ["WEB", "CALL", "SMS"],
      phone: "79110000000",
      smsEnabled: true,
    });
    expect(hit).toEqual({ channel: "OTHER", target: "79110000000", sms: true });
  });

  it("без переписки и без SMS отправлять некуда", () => {
    expect(
      pickChannel({
        conversations: [],
        order,
        phone: "79110000000",
        smsEnabled: false,
      }),
    ).toBeNull();
    expect(
      pickChannel({ conversations: [], order, phone: null, smsEnabled: true }),
    ).toBeNull();
  });
});

describe("подстановки в шаблон", () => {
  const vars = notifyVars({
    clientName: "Виктор Петрович",
    deal,
    company,
    now: new Date("2026-09-09T10:00:00Z"),
  });

  it("обращается по имени, а не по полному ФИО", () => {
    expect(vars.имя).toBe("Виктор");
  });

  it("считает остаток к доплате", () => {
    expect(vars.сумма).toBe("4500");
    expect(vars.остаток).toBe("3000");
  });

  it("собирает ссылку на страницу заказа", () => {
    expect(vars.ссылка).toBe("https://tiocrm.ru/o/abc123");
  });

  it("дату готовности пишет словами", () => {
    expect(vars.готовность).toBe("12 сентября");
  });

  it("без токена ссылки нет, а не битый адрес", () => {
    const v = notifyVars({
      clientName: "Анна",
      deal: { ...deal, publicToken: null },
      company,
    });
    expect(v.ссылка).toBe("");
  });

  it("renderTemplate вычищает неизвестные ключи и лишние пробелы", () => {
    expect(renderTemplate("Заказ {номер}: {чегото} готов", { номер: 7 })).toBe(
      "Заказ 7: готов",
    );
  });
});

describe("сборка текста события", () => {
  const vars = notifyVars({ clientName: "Анна", deal, company });

  it("выключённое событие не отправляется", () => {
    const res = buildNotifyText("ORDER_READY", NOTIFY_DEFAULTS, vars);
    expect(res.ok).toBe(false);
  });

  it("включённое событие подставляет значения", () => {
    const settings = {
      ...NOTIFY_DEFAULTS,
      templates: {
        ORDER_READY: { enabled: true, text: "{имя}, заказ №{номер} готов" },
      },
    };
    const res = buildNotifyText("ORDER_READY", settings, vars);
    expect(res).toEqual({ ok: true, text: "Анна, заказ №123 готов" });
  });

  it("шаблон, схлопнувшийся в пустоту, клиенту не уходит", () => {
    const settings = {
      ...NOTIFY_DEFAULTS,
      templates: { ORDER_READY: { enabled: true, text: "{ссылка}" } },
    };
    const empty = notifyVars({
      clientName: "Анна",
      deal: { ...deal, publicToken: null },
      company,
    });
    expect(buildNotifyText("ORDER_READY", settings, empty).ok).toBe(false);
  });
});

describe("тихие часы", () => {
  it("интервал через полночь охватывает ночь", () => {
    expect(inQuietHours(23, 21, 9)).toBe(true);
    expect(inQuietHours(3, 21, 9)).toBe(true);
    expect(inQuietHours(12, 21, 9)).toBe(false);
    expect(inQuietHours(9, 21, 9)).toBe(false);
  });

  it("одинаковые границы означают «тихих часов нет»", () => {
    expect(inQuietHours(3, 0, 0)).toBe(false);
  });

  it("выключенные уведомления не шлются даже днём", () => {
    expect(canSendNow(new Date("2026-09-09T09:00:00Z"), NOTIFY_DEFAULTS)).toBe(
      false,
    );
  });

  it("включённые уведомления днём проходят, ночью — нет", () => {
    const on = { ...NOTIFY_DEFAULTS, enabled: true };
    // 12:00 UTC = 15:00 МСК
    expect(canSendNow(new Date("2026-09-09T12:00:00Z"), on)).toBe(true);
    // 23:00 UTC = 02:00 МСК следующего дня
    expect(canSendNow(new Date("2026-09-09T23:00:00Z"), on)).toBe(false);
  });
});

describe("напоминание забрать заказ", () => {
  const now = new Date("2026-09-09T12:00:00Z");

  it("срабатывает, когда заказ лежит дольше срока", () => {
    expect(
      needsPickupReminder({
        readySince: new Date("2026-09-05T12:00:00Z"),
        days: 3,
        now,
      }),
    ).toBe(true);
  });

  it("молчит, пока срок не вышел", () => {
    expect(
      needsPickupReminder({
        readySince: new Date("2026-09-08T12:00:00Z"),
        days: 3,
        now,
      }),
    ).toBe(false);
  });

  it("без даты готовности напоминать не о чем", () => {
    expect(needsPickupReminder({ readySince: null, days: 3, now })).toBe(false);
  });
});
