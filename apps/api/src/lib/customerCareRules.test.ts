import { describe, expect, it } from "bun:test";
import {
  CARE_TEMPLATES,
  careSettings,
  careSurveyInput,
  careSurveySelected,
  hasCarePlaceholders,
  needsSource,
  renderCareText,
  careRedeemLimit,
  loyaltySettings,
  isCareCleaning,
} from "@crmbase/shared";

describe("Правила заботы из 24 сценариев", () => {
  it("бонусы оплачивают только химчистку, а не ремонт или весь смешанный заказ", () => {
    expect(isCareCleaning({ id: "clean", name: "Химчистка" })).toBe(true);
    expect(isCareCleaning({ name: "Ремонт" })).toBe(false);
    expect(isCareCleaning({ id: "chosen", name: "Уход" }, ["chosen"])).toBe(
      true,
    );
    const p = {
      total: 2000,
      subtotal: 2000,
      cleaningSubtotal: 1000,
      discount: 0,
      balance: 1000,
      paid: 0,
      bonusPaid: 0,
      settings: loyaltySettings.parse({}),
    };
    expect(careRedeemLimit(p).limit).toBe(500);
    expect(careRedeemLimit({ ...p, cleaningSubtotal: 0 }).limit).toBe(0);
    expect(careRedeemLimit({ ...p, bonusPaid: 300 }).limit).toBe(200);
    expect(careRedeemLimit({ ...p, paid: 1800 }).limit).toBe(200);
  });
  it("распределяет скидку только по явно выбранному правилу", () => {
    const p = {
      total: 1800,
      subtotal: 2000,
      cleaningSubtotal: 1000,
      discount: 200,
      balance: 1000,
      paid: 0,
      bonusPaid: 0,
      settings: loyaltySettings.parse({}),
    };
    expect(careRedeemLimit(p).needsManualBase).toBe(true);
    expect(careRedeemLimit({ ...p, manualBase: 800 }).limit).toBe(400);
    expect(careRedeemLimit({ ...p, manualBase: 1001 }).needsManualBase).toBe(
      true,
    );
    expect(
      careRedeemLimit({
        ...p,
        settings: { ...p.settings, cleaningDiscountRule: "PROPORTIONAL" },
      }).limit,
    ).toBe(450);
    expect(
      careRedeemLimit({
        ...p,
        settings: { ...p.settings, cleaningDiscountRule: "CLEAN_FIRST" },
      }).limit,
    ).toBe(400);
  });
  it("не требует распределять скидку, когда весь заказ состоит из химчистки", () => {
    const result = careRedeemLimit({
      total: 800,
      subtotal: 1000,
      cleaningSubtotal: 1000,
      discount: 200,
      balance: 1000,
      paid: 0,
      bonusPaid: 0,
      settings: loyaltySettings.parse({}),
    });
    expect(result.limit).toBe(400);
    expect(result.needsManualBase).toBe(false);
  });
  it("нельзя завершить успехом или отказом без источника", () => {
    for (const kind of ["WON", "LOST"]) {
      expect(needsSource(kind, null)).toBe(true);
      expect(needsSource(kind, "  ")).toBe(true);
      expect(needsSource(kind, "source-1")).toBe(false);
    }
    expect(needsSource("OPEN", null)).toBe(false);
  });
  it("не запускает отправку настройками по умолчанию", () => {
    expect(careSettings.parse({}).enabled).toBe(false);
    expect(careSettings.parse({}).sendEnabled).toBe(false);
  });
  it("не выдумывает отсутствующие данные или фактический баланс", () => {
    const text = renderCareText("{имя}, баланс {бонусы}. {ссылка}", {
      имя: "Анна",
      бонусы: "0",
    });
    expect(text).toBe("Анна, баланс 0. {ссылка}");
    expect(hasCarePlaceholders(text)).toBe(true);
    expect(hasCarePlaceholders("Стоимость [сумма] ₽")).toBe(true);
    expect(hasCarePlaceholders("Стоимость 1500 ₽")).toBe(false);
  });
  it("не отбирает ответы по предполагаемой оценке", () => {
    expect(careSurveySelected(10, "EVERY_NTH", 5, 0.99)).toBe(true);
    expect(careSurveySelected(11, "EVERY_NTH", 5, 0)).toBe(false);
    expect(careSurveySelected(11, "RANDOM", 5, 0.19)).toBe(true);
    expect(careSurveySelected(11, "RANDOM", 5, 0.2)).toBe(false);
    expect(careSurveySelected(11, "ALL", 5, 0.99)).toBe(true);
  });
  it("сохраняет нулевую оценку и требует все три ответа анкеты", () => {
    expect(
      careSurveyInput.safeParse({
        recommendation: "0",
        result: "1",
        factor: "QUALITY",
      }).success,
    ).toBe(true);
    expect(
      careSurveyInput.safeParse({
        recommendation: "11",
        result: "1",
        factor: "QUALITY",
      }).success,
    ).toBe(false);
    expect(
      careSurveyInput.safeParse({ recommendation: "8", result: "5" }).success,
    ).toBe(false);
  });
  it("обещает бонус за честный отзыв с фото, независимо от оценки", () => {
    const text = CARE_TEMPLATES.find((t) => t.code === "REVIEW")!.text;
    expect(text).toContain("300 бонусных");
    expect(text).toContain("с фото");
    expect(text).toContain("Оценка может быть любой");
    expect(text).not.toContain("Если всё понравилось");
  });
  it("содержит обязательные дополнения владельца", () => {
    expect(CARE_TEMPLATES.find((t) => t.code === "DELIVERY")!.text).toContain(
      "двух вещей доставка бесплатная",
    );
    const cleaning = CARE_TEMPLATES.find((t) => t.code === "CLEANING")!.text;
    expect(cleaning).toContain("стельками и шнурками");
    expect(cleaning).not.toContain("уничтожаем");
    expect(CARE_TEMPLATES.some((t) => t.code === "BIRTHDAY")).toBe(true);
  });
});
