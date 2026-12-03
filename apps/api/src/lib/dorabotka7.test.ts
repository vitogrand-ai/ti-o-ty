/**
 * Тесты общих правил доработки 7.
 *
 * Главный из них — первый: «по умолчанию выключено всё». Доработка не
 * согласована с заказчиком, и эта гарантия должна ломаться тестом, а не
 * обнаруживаться в проде.
 */
import { describe, expect, it } from "bun:test";
import {
  COMPLAINT_OPEN_STATUSES,
  DELIVERY_STATUSES,
  FEATURE_DEFAULTS,
  FEATURE_HINTS,
  FEATURE_KEYS,
  FEATURE_LABELS,
  FEATURE_SECTIONS,
  ROLE_ACCESS,
  buildReceiptItems,
  canAccess,
  canChangeDeliveryStatus,
  complaintRate,
  featureEnabled,
  featureFlags,
} from "@crmbase/shared";

describe("флаги модулей", () => {
  it("по умолчанию выключено всё", () => {
    for (const key of FEATURE_KEYS) {
      expect(FEATURE_DEFAULTS[key]).toBe(false);
    }
  });

  it("пустая и битая настройка тоже означают «выключено»", () => {
    expect(featureFlags.parse({})).toEqual(FEATURE_DEFAULTS);
    // Чужие ключи игнорируются, известные остаются выключенными
    expect(featureFlags.parse({ чтотото: true }).notify).toBe(false);
  });

  it("у каждого модуля есть подпись и пояснение для настроек", () => {
    for (const key of FEATURE_KEYS) {
      expect(FEATURE_LABELS[key]?.length).toBeGreaterThan(3);
      expect(FEATURE_HINTS[key]?.length).toBeGreaterThan(10);
    }
  });
});

describe("видимость разделов", () => {
  it("разделы доработки скрыты, пока модуль не включён", () => {
    for (const section of Object.keys(FEATURE_SECTIONS)) {
      expect(featureEnabled(section, FEATURE_DEFAULTS)).toBe(false);
    }
  });

  it("включённый модуль открывает свой раздел", () => {
    const on = { ...FEATURE_DEFAULTS, materials: true };
    expect(featureEnabled("materials", on)).toBe(true);
    expect(featureEnabled("payroll", on)).toBe(false);
  });

  it("старые разделы флагом не ограничены", () => {
    for (const section of [
      "deals",
      "clients",
      "funnel",
      "finance",
      "workshop",
    ]) {
      expect(featureEnabled(section, FEATURE_DEFAULTS)).toBe(true);
    }
  });

  it("каждый раздел доработки описан в правах ролей", () => {
    for (const section of Object.keys(FEATURE_SECTIONS)) {
      expect(ROLE_ACCESS[section]?.length).toBeGreaterThan(0);
    }
  });
});

describe("роль курьера", () => {
  it("видит доставку, справку и свои IT-заявки", () => {
    const open = Object.keys(ROLE_ACCESS).filter((s) =>
      canAccess(s, "COURIER"),
    );
    expect(open).toEqual(["itTickets", "help", "delivery"]);
  });

  it("не имеет доступа к деньгам и клиентам", () => {
    expect(canAccess("finance", "COURIER")).toBe(false);
    expect(canAccess("clients", "COURIER")).toBe(false);
    expect(canAccess("deals", "COURIER")).toBe(false);
  });
});

describe("позиции фискального чека", () => {
  const items = [
    { name: "Химчистка кроссовок", quantity: 2, lineTotal: 3000 },
    { name: "Покраска", quantity: 1, lineTotal: 1500 },
  ];

  it("полная оплата детализируется по позициям", () => {
    const rows = buildReceiptItems({
      items,
      dealAmount: 4500,
      paymentAmount: 4500,
    });
    expect(rows).toHaveLength(2);
    expect(rows.reduce((a, r) => a + r.sum, 0)).toBe(4500);
  });

  it("частичная оплата пробивается авансом одной строкой", () => {
    const rows = buildReceiptItems({
      items,
      dealAmount: 4500,
      paymentAmount: 1500,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].sum).toBe(1500);
    // Состав работ в чек на аванс по закону не попадает
    expect(rows[0].name).not.toContain("Химчистка");
  });

  it("скидка разносится по позициям, итог сходится до копейки", () => {
    const rows = buildReceiptItems({
      items,
      dealAmount: 4000, // скидка 500
      paymentAmount: 4000,
    });
    expect(rows.reduce((a, r) => a + r.sum, 0)).toBe(4000);
  });

  it("неделимая сумма всё равно даёт точный итог", () => {
    const rows = buildReceiptItems({
      items: [
        { name: "А", quantity: 1, lineTotal: 100 },
        { name: "Б", quantity: 1, lineTotal: 100 },
        { name: "В", quantity: 1, lineTotal: 100 },
      ],
      dealAmount: 100,
      paymentAmount: 100,
    });
    expect(rows.reduce((a, r) => a + r.sum, 0)).toBe(100);
  });

  it("нулевая оплата чека не даёт", () => {
    expect(
      buildReceiptItems({ items, dealAmount: 4500, paymentAmount: 0 }),
    ).toEqual([]);
  });

  it("заказ без позиций пробивается одной строкой", () => {
    const rows = buildReceiptItems({
      items: [],
      dealAmount: 900,
      paymentAmount: 900,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].sum).toBe(900);
  });
});

describe("переходы статуса рейса", () => {
  it("разрешают обычный путь курьера", () => {
    expect(canChangeDeliveryStatus("NEW", "ASSIGNED")).toBe(true);
    expect(canChangeDeliveryStatus("ASSIGNED", "EN_ROUTE")).toBe(true);
    expect(canChangeDeliveryStatus("EN_ROUTE", "DONE")).toBe(true);
  });

  it("не дают перескочить через этап", () => {
    expect(canChangeDeliveryStatus("NEW", "DONE")).toBe(false);
    expect(canChangeDeliveryStatus("NEW", "EN_ROUTE")).toBe(false);
  });

  it("выполненный рейс не переоткрывается", () => {
    for (const to of DELIVERY_STATUSES) {
      expect(canChangeDeliveryStatus("DONE", to)).toBe(to === "DONE");
    }
  });

  it("сорванный рейс можно перенести", () => {
    expect(canChangeDeliveryStatus("FAILED", "ASSIGNED")).toBe(true);
  });
});

describe("доля жалоб", () => {
  it("считается от числа заказов периода", () => {
    expect(complaintRate(3, 100)).toBe(3);
    expect(complaintRate(1, 3)).toBe(33.3);
  });

  it("без заказов метрики нет, а не ноль процентов", () => {
    expect(complaintRate(0, 0)).toBeNull();
    expect(complaintRate(5, 0)).toBeNull();
  });

  it("открытыми считаются только неразобранные", () => {
    expect(COMPLAINT_OPEN_STATUSES).toEqual(["NEW", "IN_PROGRESS"]);
  });
});
