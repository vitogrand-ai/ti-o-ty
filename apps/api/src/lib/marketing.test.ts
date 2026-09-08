import { describe, expect, it } from "bun:test";
import { isMarketingExpense, marketingTotals } from "./marketing";

describe("isMarketingExpense", () => {
  it("расход с источником — маркетинговый независимо от статьи", () => {
    expect(
      isMarketingExpense({ category: "Аренда", amount: 100, sourceId: "src1" }),
    ).toBe(true);
  });

  it("«рекламная» статья ловится по подстроке без учёта регистра", () => {
    for (const category of [
      "Реклама Авито",
      "ТАРГЕТ ВК",
      "Google Ads",
      "SEO-продвижение",
      "оплата блогеру",
    ]) {
      expect(isMarketingExpense({ category, amount: 1, sourceId: null })).toBe(
        true,
      );
    }
  });

  it("обычный расход без источника — не маркетинговый", () => {
    for (const category of ["Аренда", "Зарплата", "Связь", "Химия для цеха"]) {
      expect(isMarketingExpense({ category, amount: 1, sourceId: null })).toBe(
        false,
      );
    }
  });
});

describe("marketingTotals", () => {
  const period = { revenue: 100_000, leads: 40, newClients: 20 };

  it("суммирует только маркетинговые расходы и делит на привязанные", () => {
    const t = marketingTotals(
      [
        { category: "Реклама ВК", amount: 8000, sourceId: null },
        { category: "Авито", amount: 2000, sourceId: "avito" },
        { category: "Аренда", amount: 50_000, sourceId: null },
      ],
      period,
    );
    expect(t.adSpend).toBe(10_000);
    expect(t.attributedSpend).toBe(2000);
  });

  it("считает ROMI, стоимость лида и клиента", () => {
    const t = marketingTotals(
      [{ category: "Реклама", amount: 10_000, sourceId: null }],
      period,
    );
    expect(t.romi).toBe(10); // 100 000 / 10 000
    expect(t.cpl).toBe(250); // 10 000 / 40
    expect(t.cac).toBe(500); // 10 000 / 20
  });

  it("без расходов метрики null, а не деление на ноль", () => {
    const t = marketingTotals(
      [{ category: "Аренда", amount: 999, sourceId: null }],
      period,
    );
    expect(t.adSpend).toBe(0);
    expect(t.romi).toBeNull();
    expect(t.cpl).toBeNull();
    expect(t.cac).toBeNull();
  });

  it("без лидов/клиентов соответствующие цены null", () => {
    const t = marketingTotals(
      [{ category: "Реклама", amount: 1000, sourceId: null }],
      { revenue: 0, leads: 0, newClients: 0 },
    );
    expect(t.cpl).toBeNull();
    expect(t.cac).toBeNull();
    expect(t.romi).toBe(0);
  });

  it("гасит float-хвосты в сумме расходов", () => {
    const t = marketingTotals(
      [
        { category: "Реклама", amount: 0.1, sourceId: null },
        { category: "Реклама", amount: 0.2, sourceId: null },
      ],
      period,
    );
    expect(t.adSpend).toBe(0.3);
  });
});
