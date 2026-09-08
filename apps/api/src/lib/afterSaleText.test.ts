import { describe, expect, test } from "bun:test";
import {
  CONTROL_CALL_DAYS,
  callTaskTitle,
  reviewRequestText,
  reviewTaskTitle,
} from "./afterSaleText";

describe("заголовки задач", () => {
  // По заголовку ищется дубль, поэтому формат — часть контракта:
  // изменится он — повторная выдача заказа заведёт вторую задачу.
  test("содержат номер заказа и клиента", () => {
    expect(reviewTaskTitle(1042, "Мария")).toBe(
      "Попросить отзыв — заказ №1042 · Мария",
    );
    expect(callTaskTitle(1042, "Мария")).toBe(
      "Контрольный звонок — заказ №1042 · Мария",
    );
  });

  test("одинаковые входные данные дают одинаковый заголовок", () => {
    expect(reviewTaskTitle(7, "Пётр")).toBe(reviewTaskTitle(7, "Пётр"));
  });

  test("звоним внутри гарантийных 14 дней", () => {
    expect(CONTROL_CALL_DAYS).toBeGreaterThan(0);
    expect(CONTROL_CALL_DAYS).toBeLessThan(14);
  });
});

describe("reviewRequestText", () => {
  const link = "https://yandex.ru/maps/org/ti_o_ty/1/reviews/";

  test("номер заказа, изделие и ссылка на месте", () => {
    const text = reviewRequestText(
      1042,
      "Мария",
      "белые кроссовки",
      link,
      "Ти-О-Ту",
    );
    expect(text).toContain("Здравствуйте, Мария!");
    expect(text).toContain("(белые кроссовки)");
    expect(text).toContain("Заказ № 1042 выдан");
    expect(text).toContain(link);
    expect(text).toContain("гарантия качества 14 дней");
  });

  test("без имени — без висящей запятой", () => {
    const text = reviewRequestText(7, "   ", null, link, "Ти-О-Ту");
    expect(text.startsWith("Здравствуйте! ")).toBe(true);
  });

  test("без изделия — без пустых скобок", () => {
    const text = reviewRequestText(7, "Пётр", "  ", link, "Ти-О-Ту");
    expect(text).not.toContain("()");
  });

  test("ссылка не задана — строки со ссылкой просто нет", () => {
    const text = reviewRequestText(7, "Пётр", "сумка", "", "Ти-О-Ту");
    expect(text).not.toContain("http");
    // и текст не разваливается на двойные пустые строки
    expect(text).not.toContain("\n\n\n");
  });

  test("название компании пустое — подставляется бренд по умолчанию", () => {
    expect(reviewRequestText(7, "Пётр", null, link, "  ")).toContain(
      "«Ти-О-Ту»",
    );
  });
});
