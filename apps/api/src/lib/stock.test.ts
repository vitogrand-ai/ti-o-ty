import { applyStockMove, isLowStock } from "@crmbase/shared";
import { describe, expect, it } from "bun:test";
import { plannedWriteOff } from "./stock";

describe("plannedWriteOff", () => {
  it("складывает нормы одного материала из разных позиций заказа", () => {
    const items = [
      { productId: "p1", quantity: 1 },
      { productId: "p2", quantity: 1 },
    ];
    const norms = [
      { productId: "p1", materialId: "m1", quantity: 10 },
      { productId: "p2", materialId: "m1", quantity: 5 },
    ];
    const planned = plannedWriteOff(items, norms);
    expect(planned).toEqual([{ materialId: "m1", quantity: 15 }]);
  });

  it("умножает норму на количество в позиции и учитывает дробные значения", () => {
    const items = [{ productId: "p1", quantity: 2.5 }];
    const norms = [{ productId: "p1", materialId: "m1", quantity: 0.2 }];
    const planned = plannedWriteOff(items, norms);
    // 2.5 * 0.2 = 0.5
    expect(planned).toEqual([{ materialId: "m1", quantity: 0.5 }]);
  });

  it("несколько материалов на одну позицию дают несколько строк", () => {
    const items = [{ productId: "p1", quantity: 1 }];
    const norms = [
      { productId: "p1", materialId: "m1", quantity: 3 },
      { productId: "p1", materialId: "m2", quantity: 7 },
    ];
    const planned = plannedWriteOff(items, norms);
    expect(planned).toHaveLength(2);
    expect(planned).toEqual(
      expect.arrayContaining([
        { materialId: "m1", quantity: 3 },
        { materialId: "m2", quantity: 7 },
      ]),
    );
  });

  it("норма без совпадающей позиции не даёт строк — пустой вход даёт пустой выход", () => {
    expect(plannedWriteOff([], [])).toEqual([]);
    expect(
      plannedWriteOff(
        [{ productId: "p1", quantity: 1 }],
        [{ productId: "p2", materialId: "m1", quantity: 5 }],
      ),
    ).toEqual([]);
  });

  it("гасит float-хвосты при сложении дробных норм", () => {
    const items = [
      { productId: "p1", quantity: 1 },
      { productId: "p2", quantity: 1 },
      { productId: "p3", quantity: 1 },
    ];
    const norms = [
      { productId: "p1", materialId: "m1", quantity: 0.1 },
      { productId: "p2", materialId: "m1", quantity: 0.1 },
      { productId: "p3", materialId: "m1", quantity: 0.1 },
    ];
    const planned = plannedWriteOff(items, norms);
    expect(planned).toEqual([{ materialId: "m1", quantity: 0.3 }]);
  });
});

describe("applyStockMove (shared)", () => {
  it("IN увеличивает остаток на количество", () => {
    expect(applyStockMove(10, "IN", 5)).toBe(15);
  });

  it("OUT уменьшает остаток и может уйти в минус — списание сверх остатка не запрещено на этом уровне", () => {
    expect(applyStockMove(3, "OUT", 5)).toBe(-2);
  });

  it("ADJUST задаёт остаток напрямую, игнорируя текущее значение", () => {
    expect(applyStockMove(100, "ADJUST", 7)).toBe(7);
    expect(applyStockMove(0, "ADJUST", 42)).toBe(42);
  });

  it("округляет результат до третьего знака", () => {
    expect(applyStockMove(0.1, "IN", 0.2)).toBe(0.3);
  });
});

describe("isLowStock (shared)", () => {
  it("сигналит, когда остаток опустился до порога или ниже", () => {
    expect(isLowStock(5, 5)).toBe(true);
    expect(isLowStock(4, 5)).toBe(true);
    expect(isLowStock(6, 5)).toBe(false);
  });

  it("нулевой порог никогда не сигналит — «не отслеживаем» для этого материала", () => {
    expect(isLowStock(0, 0)).toBe(false);
    expect(isLowStock(-5, 0)).toBe(false);
  });

  it("отрицательный остаток при ненулевом пороге всё равно считается низким", () => {
    expect(isLowStock(-1, 3)).toBe(true);
  });
});
