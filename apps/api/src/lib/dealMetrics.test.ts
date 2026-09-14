import { describe, expect, it } from "bun:test";
import {
  type DealForMetrics,
  isPendingLead,
  pendingLeads,
} from "./dealMetrics";

const deal = (over: Partial<DealForMetrics> = {}): DealForMetrics => ({
  amount: 1000,
  stageKind: "OPEN",
  acceptedAt: null,
  ...over,
});

describe("что считается заявкой", () => {
  it("новый заказ в работе — заявка", () => {
    expect(isPendingLead(deal())).toBe(true);
  });

  it("принятый в работу заказ заявкой быть перестаёт", () => {
    // Именно этого ждал владелец: карточку двигают в «Приёмку изделия»,
    // и её сумма уходит из заявок в выручку, а не считается дважды
    expect(isPendingLead(deal({ acceptedAt: new Date("2026-09-09") }))).toBe(
      false,
    );
  });

  it("выданный заказ — не заявка", () => {
    expect(isPendingLead(deal({ stageKind: "WON" }))).toBe(false);
  });

  it("отказ — не заявка", () => {
    expect(isPendingLead(deal({ stageKind: "LOST" }))).toBe(false);
  });

  it("отказ до приёмки тоже уходит из заявок", () => {
    expect(isPendingLead(deal({ stageKind: "LOST", acceptedAt: null }))).toBe(
      false,
    );
  });
});

describe("итог по заявкам в работе", () => {
  it("складывает только незакрытые и непринятые", () => {
    const res = pendingLeads([
      deal({ amount: 1000 }),
      deal({ amount: 2500 }),
      deal({ amount: 9999, acceptedAt: new Date() }), // ушёл в выручку
      deal({ amount: 7777, stageKind: "WON" }),
      deal({ amount: 3333, stageKind: "LOST" }),
    ]);
    expect(res).toEqual({ amount: 3500, count: 2 });
  });

  it("пустой список даёт нули, а не пропуски", () => {
    expect(pendingLeads([])).toEqual({ amount: 0, count: 0 });
  });

  it("копейки не накапливают хвост с плавающей точкой", () => {
    const res = pendingLeads([deal({ amount: 0.1 }), deal({ amount: 0.2 })]);
    expect(res.amount).toBe(0.3);
  });

  it("когда всё принято в работу, заявок не остаётся", () => {
    const res = pendingLeads([
      deal({ amount: 1000, acceptedAt: new Date() }),
      deal({ amount: 2000, acceptedAt: new Date() }),
    ]);
    expect(res).toEqual({ amount: 0, count: 0 });
  });
});
