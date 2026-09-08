import { describe, expect, it } from "bun:test";
import { itemCategoryFor } from "@crmbase/shared";

describe("itemCategoryFor — категория изделия по названию", () => {
  it("узнаёт обувь во всех привычных написаниях", () => {
    expect(itemCategoryFor("Кроссовки")).toBe("Обувь");
    expect(itemCategoryFor("кроссовки Nike +2")).toBe("Обувь");
    expect(itemCategoryFor("Ботиночки детские")).toBe("Обувь");
    expect(itemCategoryFor("САПОГИ замшевые")).toBe("Обувь");
  });

  it("различает сумки, верхнюю одежду и остальную одежду", () => {
    expect(itemCategoryFor("Сумочка")).toBe("Сумка");
    expect(itemCategoryFor("Рюкзак")).toBe("Сумка");
    expect(itemCategoryFor("Куртка кожаная")).toBe("Куртка");
    expect(itemCategoryFor("Дублёнка")).toBe("Куртка");
    expect(itemCategoryFor("Джинсы")).toBe("Одежда");
  });

  it("«ё» и регистр не мешают", () => {
    expect(itemCategoryFor("кошелёк")).toBe("Сумка");
    expect(itemCategoryFor("Кошелек")).toBe("Сумка");
  });

  it("неизвестное изделие оставляет без категории", () => {
    expect(itemCategoryFor("Ковёр")).toBeNull();
    expect(itemCategoryFor("")).toBeNull();
    expect(itemCategoryFor(null)).toBeNull();
    expect(itemCategoryFor(undefined)).toBeNull();
  });
});
