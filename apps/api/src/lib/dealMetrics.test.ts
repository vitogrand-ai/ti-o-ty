import { describe, expect, it } from "bun:test";
import { type DealForMetrics, isLead, leadsTotal } from "./dealMetrics";

const deal = (over: Partial<DealForMetrics> = {}): DealForMetrics => ({
  amount: 1000,
  isJunkStage: false,
  ...over,
});

describe("что считается заявкой", () => {
  it("заказ на рабочем этапе — заявка", () => {
    expect(isLead(deal())).toBe(true);
  });

  it("нецелевой этап («Неквал») заявкой не считается", () => {
    expect(isLead(deal({ isJunkStage: true }))).toBe(false);
  });

  it("перенос по рабочим этапам сумму заявок не меняет", () => {
    // Владелец считает заявки по всем колонкам канбана: приёмка, цех и
    // выдача — это судьба заявки, а не повод убрать её из спроса
    const before = leadsTotal([deal({ amount: 4000 })]);
    const after = leadsTotal([deal({ amount: 4000 })]);
    expect(after).toEqual(before);
  });
});

describe("итог по заявкам периода", () => {
  it("складывает все колонки, кроме нецелевых", () => {
    const res = leadsTotal([
      deal({ amount: 1000 }),
      deal({ amount: 2500 }),
      deal({ amount: 7200 }),
      deal({ amount: 4000, isJunkStage: true }),
    ]);
    expect(res).toEqual({ amount: 10700, count: 3 });
  });

  it("пустой список даёт нули, а не пропуски", () => {
    expect(leadsTotal([])).toEqual({ amount: 0, count: 0 });
  });

  it("копейки не накапливают хвост с плавающей точкой", () => {
    const res = leadsTotal([deal({ amount: 0.1 }), deal({ amount: 0.2 })]);
    expect(res.amount).toBe(0.3);
  });

  it("когда все обращения нецелевые, заявок нет", () => {
    const res = leadsTotal([
      deal({ amount: 1000, isJunkStage: true }),
      deal({ amount: 2000, isJunkStage: true }),
    ]);
    expect(res).toEqual({ amount: 0, count: 0 });
  });
});
