import { describe, expect, test } from "bun:test";
import {
  LOYALTY_DEFAULTS,
  cashbackFor,
  expiryFrom,
  inviteDiscountFor,
  levelFor,
  makeReferralCode,
  maxRedeem,
  nextLevelProgress,
  npsBreakdown,
  npsGroup,
  npsScore,
  formatPhone,
} from "@crmbase/shared";

describe("уровни лояльности", () => {
  test("уровня два: базовый до 50к, постоянный — от 50к", () => {
    expect(levelFor(0)).toBe("START");
    expect(levelFor(49999)).toBe("START");
    expect(levelFor(50000)).toBe("TITAN");
    expect(levelFor(1000000)).toBe("TITAN");
  });

  test("прогресс до постоянного уровня", () => {
    const p = nextLevelProgress(20000);
    expect(p?.next).toBe("TITAN");
    expect(p?.left).toBe(30000);
    expect(p?.pct).toBe(40);
  });

  test("на максимальном уровне прогресса нет", () => {
    expect(nextLevelProgress(50000)).toBeNull();
  });
});

describe("кэшбэк", () => {
  test("единая ставка 7% для всех, округление вниз", () => {
    // Доработка 6, п. 6: уровень на ставку больше не влияет
    expect(cashbackFor(3000, "START")).toBe(210);
    expect(cashbackFor(3000, "TITAN")).toBe(210);
    expect(cashbackFor(999, "START")).toBe(69); // 69.93 → вниз
  });

  test("ставку можно поменять в настройках программы", () => {
    const cfg = { ...LOYALTY_DEFAULTS, cashbackPct: 5 };
    expect(cashbackFor(3000, "START", cfg)).toBe(150);
  });

  test("база — только оплата деньгами: ноль и минус не начисляют", () => {
    expect(cashbackFor(0, "TITAN")).toBe(0);
    expect(cashbackFor(-500, "TITAN")).toBe(0);
  });

  test("выключенная программа не начисляет", () => {
    const off = { ...LOYALTY_DEFAULTS, enabled: false };
    expect(cashbackFor(3000, "TITAN", off)).toBe(0);
  });
});

describe("списание бонусов", () => {
  test("не больше половины заказа", () => {
    expect(maxRedeem(3000, 5000)).toBe(1500);
  });

  test("не больше баланса", () => {
    expect(maxRedeem(3000, 400)).toBe(400);
  });

  test("нулевой заказ и пустой баланс дают ноль", () => {
    expect(maxRedeem(0, 5000)).toBe(0);
    expect(maxRedeem(3000, 0)).toBe(0);
  });

  test("баланс не уходит в минус при отрицательных входных", () => {
    expect(maxRedeem(-100, -50)).toBe(0);
  });
});

describe("сгорание", () => {
  test("срок жизни по умолчанию — полгода", () => {
    expect(LOYALTY_DEFAULTS.ttlDays).toBe(180);
  });

  test("дата сгорания = дата начисления + срок", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    expect(expiryFrom(from, 180).toISOString()).toBe(
      "2026-06-30T00:00:00.000Z",
    );
  });
});

describe("промокод участника", () => {
  test("формат TIO-XXXX без похожих символов", () => {
    const code = makeReferralCode(() => 0.5);
    expect(code).toMatch(/^TIO-[ACEFHKLMNPRTUVWXY3479]{4}$/);
  });
});

describe("NPS", () => {
  test("группы по шкале 0–10", () => {
    expect(npsGroup(0)).toBe("critic");
    expect(npsGroup(6)).toBe("critic");
    expect(npsGroup(7)).toBe("neutral");
    expect(npsGroup(8)).toBe("neutral");
    expect(npsGroup(9)).toBe("promoter");
    expect(npsGroup(10)).toBe("promoter");
  });

  test("пример из брифа: 60 промоутеров, 25 критиков, 15 нейтралов → 35", () => {
    const scores = [
      ...Array(60).fill(10),
      ...Array(25).fill(3),
      ...Array(15).fill(8),
    ];
    expect(npsScore(scores)).toBe(35);
  });

  test("нейтралы в расчёт не идут", () => {
    expect(npsScore([7, 8, 7, 8])).toBe(0);
  });

  test("пустой набор — метрики ещё нет", () => {
    expect(npsScore([])).toBeNull();
  });

  test("оценки вне шкалы отбрасываются", () => {
    expect(npsScore([10, 99, -5])).toBe(100);
  });

  test("разбивка считает все три группы", () => {
    expect(npsBreakdown([10, 9, 8, 7, 5, 0])).toEqual({
      promoters: 2,
      neutrals: 2,
      critics: 2,
      total: 6,
    });
  });
});

describe("единый формат телефона", () => {
  test("российские номера приводятся к маске", () => {
    expect(formatPhone("89991234567")).toBe("+7 (999) 123-45-67");
    expect(formatPhone("9991234567")).toBe("+7 (999) 123-45-67");
    expect(formatPhone("+7 999 123 45 67")).toBe("+7 (999) 123-45-67");
  });

  test("пустое значение — пустая строка", () => {
    expect(formatPhone(null)).toBe("");
    expect(formatPhone("")).toBe("");
  });
});

describe("скидка приглашённому другу", () => {
  test("считается процентом от суммы позиций", () => {
    expect(inviteDiscountFor(4000, 10)).toBe(400);
    expect(inviteDiscountFor(3333, 10)).toBe(333.3);
  });

  test("без скидки и без заказа даёт ноль", () => {
    expect(inviteDiscountFor(4000, 0)).toBe(0);
    expect(inviteDiscountFor(0, 10)).toBe(0);
    expect(inviteDiscountFor(-100, 10)).toBe(0);
  });

  test("процент выше 100 не съедает больше суммы заказа", () => {
    expect(inviteDiscountFor(4000, 200)).toBe(4000);
  });

  test("выключенная программа скидку не даёт", () => {
    expect(
      inviteDiscountFor(4000, 10, { ...LOYALTY_DEFAULTS, enabled: false }),
    ).toBe(0);
  });
});
