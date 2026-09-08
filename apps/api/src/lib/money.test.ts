import { describe, expect, it } from "bun:test";
import {
  dealAmount,
  dueTotal,
  lineTotal,
  normalizePhone,
  paidTotal,
  round2,
  subtotalOf,
} from "@crmbase/shared";

describe("денежная математика сделки (@crmbase/shared)", () => {
  it("round2 гасит float-хвосты", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(1234.5678)).toBe(1234.57);
  });

  it("lineTotal = цена × количество", () => {
    expect(lineTotal(1500, 2)).toBe(3000);
    expect(lineTotal(99.99, 3)).toBe(299.97);
  });

  it("subtotalOf суммирует позиции", () => {
    expect(subtotalOf([{ lineTotal: 100 }, { lineTotal: 250.5 }])).toBe(350.5);
    expect(subtotalOf([])).toBe(0);
  });

  it("dealAmount: из позиций минус скидка, не уходит в минус", () => {
    const items = [{ lineTotal: 1000 }, { lineTotal: 500 }];
    expect(dealAmount(items, 200, 999)).toBe(1300); // ручная сумма игнорируется
    expect(dealAmount(items, 5000, 0)).toBe(0); // скидка больше суммы
  });

  it("dealAmount: без позиций — сумма вручную", () => {
    expect(dealAmount([], 100, 7500)).toBe(7500);
  });

  it("dealAmount: работа курьера в сумму заказа не входит", () => {
    // Стоимость вывоза и доставки живёт отдельными полями сделки и
    // печатается отдельной строкой — формула суммы её не знает
    expect(dealAmount.length).toBe(3);
  });

  it("paidTotal и dueTotal", () => {
    const payments = [{ amount: 300 }, { amount: 200 }];
    expect(paidTotal(payments)).toBe(500);
    expect(dueTotal(1200, 500)).toBe(700);
    expect(dueTotal(400, 500)).toBe(0); // переплата не даёт минус
  });
});

describe("normalizePhone", () => {
  it("приводит форматы РФ к каноническому виду", () => {
    expect(normalizePhone("+7 (999) 123-45-67")).toBe("79991234567");
    expect(normalizePhone("8 999 123 45 67")).toBe("79991234567");
    expect(normalizePhone("9991234567")).toBe("79991234567");
  });

  it("пустое и без цифр — null", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("абв")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});
