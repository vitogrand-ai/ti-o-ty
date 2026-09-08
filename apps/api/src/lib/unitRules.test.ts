import { describe, expect, it } from "bun:test";
import { code128Widths, makeBarcode, parseBarcode } from "@crmbase/shared";
import { itemLabel, parseWorkshopState, unitLabelsOf } from "./unitRules";

describe("штрих-код изделия", () => {
  it("собирает человекочитаемый код с нулями", () => {
    expect(makeBarcode(123, 1)).toBe("TIO000123-01");
    expect(makeBarcode(1, 12)).toBe("TIO000001-12");
  });

  it("разбирает свой код обратно", () => {
    expect(parseBarcode("TIO000123-01")).toEqual({
      dealNumber: 123,
      position: 1,
    });
    // Приёмщик набирает руками — регистр и пробелы не должны мешать
    expect(parseBarcode("  tio000123-01 ")).toEqual({
      dealNumber: 123,
      position: 1,
    });
  });

  it("чужой код не принимает", () => {
    expect(parseBarcode("4600051000057")).toBeNull();
    expect(parseBarcode("TIO123-1")).toBeNull();
    expect(parseBarcode("")).toBeNull();
  });
});

describe("кодирование Code 128", () => {
  it("даёт полосы: старт, данные, контроль, стоп", () => {
    const widths = code128Widths("TIO000123-01");
    // 12 символов данных + старт + контрольная сумма = 14 шаблонов по 6
    // элементов, плюс семиэлементный стоп-символ
    expect(widths).toHaveLength(14 * 6 + 7);
    expect(widths.every((w) => w >= 1 && w <= 4)).toBe(true);
  });

  it("начинается со старт-символа набора B", () => {
    // Шаблон 104 (Start B) — «211214»
    expect(code128Widths("A").slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4]);
  });

  it("заканчивается стоп-символом", () => {
    const widths = code128Widths("A");
    expect(widths.slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2]);
  });

  it("контрольная сумма зависит от содержимого", () => {
    const a = code128Widths("TIO000123-01");
    const b = code128Widths("TIO000123-02");
    expect(a).not.toEqual(b);
  });

  it("кириллицу и пустую строку отвергает", () => {
    expect(() => code128Widths("Кроссовки")).toThrow();
    expect(() => code128Widths("")).toThrow();
  });
});

describe("подпись изделия", () => {
  it("склеивает заполненные поля через запятую", () => {
    expect(
      itemLabel({
        itemName: "Кроссовки",
        itemBrand: "Nike",
        itemColor: "Белый",
      }),
    ).toBe("Кроссовки, Nike, Белый");
  });

  it("пропускает пустые поля", () => {
    expect(
      itemLabel({ itemName: "Сумка", itemBrand: null, itemColor: "  " }),
    ).toBe("Сумка");
    expect(itemLabel({})).toBe("");
  });
});

describe("разбор «Светофора»", () => {
  it("берёт только записи с подписью", () => {
    const state = parseWorkshopState([
      { label: "Кроссовки", status: "RED", note: "пятно" },
      { status: "GREEN" },
      null,
      "мусор",
    ]);
    expect(state).toHaveLength(1);
    expect(state[0]).toEqual({
      label: "Кроссовки",
      status: "RED",
      note: "пятно",
    });
  });

  it("подставляет умолчания для неполной записи", () => {
    expect(parseWorkshopState([{ label: "Сумка" }])[0]).toEqual({
      label: "Сумка",
      status: "GRAY",
      note: "",
    });
  });

  it("не массив — пустой список", () => {
    expect(parseWorkshopState(null)).toEqual([]);
    expect(parseWorkshopState({ label: "Сумка" })).toEqual([]);
  });
});

describe("состав изделий для этикеток", () => {
  it("«Светофор» важнее позиций заказа", () => {
    const units = unitLabelsOf({
      workshopState: [
        { label: "Кроссовки, Nike", status: "YELLOW", note: "" },
        { label: "Сумка, Coach", status: "GRAY", note: "" },
      ],
      items: [{ itemName: "Ботинки", quantity: 5 }],
    });
    expect(units).toEqual([
      { label: "Кроссовки, Nike", status: "YELLOW" },
      { label: "Сумка, Coach", status: "GRAY" },
    ]);
  });

  it("количество в позиции даёт столько же наклеек", () => {
    const units = unitLabelsOf({
      items: [
        { itemName: "Кроссовки", itemBrand: "Nike", quantity: 2 },
        { itemName: "Сумка", quantity: 1 },
      ],
    });
    expect(units.map((u) => u.label)).toEqual([
      "Кроссовки, Nike",
      "Кроссовки, Nike",
      "Сумка",
    ]);
    expect(units.every((u) => u.status === "GRAY")).toBe(true);
  });

  it("дробное количество — это работа, а не вещи: одна наклейка", () => {
    const units = unitLabelsOf({
      items: [{ itemName: "Покраска", quantity: 0.5 }],
    });
    expect(units).toHaveLength(1);
  });

  it("заказ без позиций описан полями карточки", () => {
    const units = unitLabelsOf({
      itemName: "Дублёнка",
      itemColor: "Коричневый",
      items: [],
    });
    expect(units).toEqual([{ label: "Дублёнка, Коричневый", status: "GRAY" }]);
  });

  it("пустой заказ не даёт наклеек", () => {
    expect(unitLabelsOf({ items: [] })).toEqual([]);
  });
});
