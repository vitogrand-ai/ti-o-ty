/**
 * Юнит-тесты чистой логики зарплаты: без БД, без Prisma. Формулы
 * `payrollBase`/`accrualFor`/`pickPayrollRule` приехали из `@crmbase/shared`,
 * но проверяем их здесь же — вместе с `itemCountOf` они образуют весь расчёт
 * начисления, и тест должен показывать целиком, как он работает.
 */
import { accrualFor, payrollBase, pickPayrollRule } from "@crmbase/shared";
import { describe, expect, it } from "bun:test";
import { itemCountOf } from "./payroll";

describe("payrollBase", () => {
  it("вычитает сумму стороннего цеха из суммы заказа", () => {
    expect(
      payrollBase({ amount: 3000, contractorSum: 1000, ownWorkshop: false }),
    ).toBe(2000);
  });

  it("при своём цехе долю подрядчика не вычитает", () => {
    expect(
      payrollBase({ amount: 3000, contractorSum: 1000, ownWorkshop: true }),
    ).toBe(3000);
  });

  it("не уходит в минус, если подрядчику ушло больше суммы заказа", () => {
    expect(
      payrollBase({ amount: 1000, contractorSum: 5000, ownWorkshop: false }),
    ).toBe(0);
  });

  it("без указанного contractorSum считает всю сумму базой", () => {
    expect(payrollBase({ amount: 1500, ownWorkshop: false })).toBe(1500);
  });
});

describe("accrualFor", () => {
  it("процент от работ считается от базы, а не от полной суммы", () => {
    expect(
      accrualFor(
        { kind: "PERCENT_WORK", value: 30 },
        { base: 2000, itemCount: 1 },
      ),
    ).toBe(600);
  });

  it("ставка за изделие умножается на их количество", () => {
    expect(
      accrualFor({ kind: "PER_ITEM", value: 150 }, { base: 0, itemCount: 4 }),
    ).toBe(600);
  });

  it("оклад — фиксированная сумма правила, база и число изделий не влияют", () => {
    expect(
      accrualFor(
        { kind: "SALARY", value: 40000 },
        { base: 999, itemCount: 99 },
      ),
    ).toBe(40000);
  });

  it("премия — сумма правила как есть", () => {
    expect(
      accrualFor({ kind: "BONUS", value: 2000 }, { base: 0, itemCount: 0 }),
    ).toBe(2000);
  });

  it("отрицательная премия — удержание, знак сохраняется", () => {
    expect(
      accrualFor({ kind: "BONUS", value: -500 }, { base: 0, itemCount: 0 }),
    ).toBe(-500);
  });
});

interface Rule {
  userId?: string | null;
  role?: "ADMIN" | "MASTER_CLEAN" | null;
  active: boolean;
}

describe("pickPayrollRule", () => {
  const user = { id: "u1", role: "MASTER_CLEAN" as const };

  it("личное правило перекрывает правило роли", () => {
    const rules: Rule[] = [
      { role: "MASTER_CLEAN", active: true },
      { userId: "u1", active: true },
    ];
    const picked = pickPayrollRule(rules, user);
    expect(picked).toBe(rules[1]);
  });

  it("при отсутствии личного правила берётся правило роли", () => {
    const rules: Rule[] = [{ role: "MASTER_CLEAN", active: true }];
    expect(pickPayrollRule(rules, user)).toBe(rules[0]);
  });

  it("выключенные правила игнорируются", () => {
    const rules: Rule[] = [
      { userId: "u1", active: false },
      { role: "MASTER_CLEAN", active: false },
    ];
    expect(pickPayrollRule(rules, user)).toBeUndefined();
  });

  it("нет подходящего правила — undefined", () => {
    const rules: Rule[] = [{ role: "ADMIN", active: true }];
    expect(pickPayrollRule(rules, user)).toBeUndefined();
  });
});

describe("itemCountOf", () => {
  it("пустой список позиций — 0 изделий", () => {
    expect(itemCountOf([])).toBe(0);
  });

  it("целые количества суммируются как есть", () => {
    expect(itemCountOf([{ quantity: 2 }, { quantity: 3 }])).toBe(5);
  });

  it("дробное количество округляется вверх до целого", () => {
    expect(itemCountOf([{ quantity: 1.2 }])).toBe(2);
  });

  it("сумма дробных округляется вверх целиком, а не по позициям", () => {
    // 0.5 + 0.5 = 1 изделие, а не 1 + 1 = 2 при округлении каждой позиции отдельно
    expect(itemCountOf([{ quantity: 0.5 }, { quantity: 0.5 }])).toBe(1);
  });

  it("хотя бы одна позиция — минимум 1 изделие, даже если сумма меньше единицы", () => {
    expect(itemCountOf([{ quantity: 0.1 }])).toBe(1);
  });
});
