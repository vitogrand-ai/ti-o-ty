import { describe, expect, test } from "bun:test";
import {
  type PortalStage,
  newPortalToken,
  orderSteps,
  paymentSummary,
  readyLabel,
} from "./portal";

/** Стандартная воронка химчистки: рабочие этапы + финальные. */
const STAGES: PortalStage[] = [
  { id: "s1", name: "Новый заказ", kind: "OPEN", position: 0 },
  { id: "s2", name: "Приёмка изделия", kind: "OPEN", position: 1 },
  { id: "s3", name: "Цех", kind: "OPEN", position: 2 },
  { id: "won", name: "Выдан", kind: "WON", position: 98 },
  { id: "lost", name: "Отказ", kind: "LOST", position: 99 },
];

describe("newPortalToken", () => {
  test("32 hex-символа и каждый раз новый", () => {
    const a = newPortalToken();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(newPortalToken());
  });
});

describe("orderSteps", () => {
  test("рабочие этапы по порядку, успешный — последним шагом", () => {
    const steps = orderSteps(STAGES, "s2");
    expect(steps.map((s) => s.label)).toEqual([
      "Новый заказ",
      "Приёмка изделия",
      "Цех",
      "Выдан",
    ]);
  });

  test("пройденные — только предыдущие; будущие не закрашиваем", () => {
    const steps = orderSteps(STAGES, "s3");
    expect(steps.map((s) => s.past)).toEqual([true, true, false, false]);
    expect(steps.map((s) => s.current)).toEqual([false, false, true, false]);
  });

  test("выданный заказ: пройден весь путь", () => {
    const steps = orderSteps(STAGES, "won");
    expect(steps.map((s) => s.past)).toEqual([true, true, true, false]);
    expect(steps.at(-1)?.current).toBe(true);
  });

  test("отказ: путь не показываем — он не пройден и не будет", () => {
    expect(orderSteps(STAGES, "lost")).toEqual([]);
  });

  test("неизвестный этап — пустая шкала, а не сломанная страница", () => {
    expect(orderSteps(STAGES, "нет-такого")).toEqual([]);
  });

  test("порядок берётся из position, а не из порядка в массиве", () => {
    const shuffled = [STAGES[2], STAGES[0], STAGES[1], STAGES[3]].filter(
      (s): s is PortalStage => !!s,
    );
    expect(orderSteps(shuffled, "s1").map((s) => s.label)).toEqual([
      "Новый заказ",
      "Приёмка изделия",
      "Цех",
      "Выдан",
    ]);
  });
});

describe("readyLabel", () => {
  const now = new Date("2026-08-26T09:00:00+03:00");

  test("выданный заказ — про срок больше не пишем", () => {
    expect(
      readyLabel(new Date("2026-08-20T12:00:00+03:00"), true, now),
    ).toEqual({ label: "Заказ выдан", overdue: false });
  });

  test("срок не проставлен — «уточняем»", () => {
    expect(readyLabel(null, false, now).label).toBe("Срок уточняем");
  });

  test("готовность сегодня", () => {
    expect(
      readyLabel(new Date("2026-08-26T18:00:00+03:00"), false, now).label,
    ).toBe("Готовность сегодня");
  });

  test("будущий срок — плановая готовность", () => {
    expect(
      readyLabel(new Date("2026-08-29T12:00:00+03:00"), false, now),
    ).toEqual({ label: "Плановая готовность", overdue: false });
  });

  test("просроченный срок клиенту не показываем как просрочку", () => {
    const r = readyLabel(new Date("2026-08-24T12:00:00+03:00"), false, now);
    expect(r.label).toBe("Срок уточняем");
    expect(r.overdue).toBe(true);
  });

  test("граница суток считается по МСК, а не по UTC", () => {
    // 26 августа 00:30 МСК — это ещё 25-е по UTC; для клиента срок «сегодня»
    const late = new Date("2026-08-26T00:30:00+03:00");
    expect(readyLabel(late, false, now).label).toBe("Готовность сегодня");
  });
});

describe("paymentSummary", () => {
  test("оплат нет — вся сумма к оплате", () => {
    expect(paymentSummary(3500, [])).toEqual({
      paid: 0,
      due: 3500,
      state: "unpaid",
      label: "К оплате",
    });
  });

  test("частичная оплата — предоплата и остаток", () => {
    expect(paymentSummary(3500, [{ amount: 1500 }])).toEqual({
      paid: 1500,
      due: 2000,
      state: "partial",
      label: "Внесена предоплата",
    });
  });

  test("оплачено полностью", () => {
    const r = paymentSummary(3500, [{ amount: 1500 }, { amount: 2000 }]);
    expect(r.state).toBe("paid");
    expect(r.due).toBe(0);
  });

  test("переплата не уводит остаток в минус", () => {
    expect(paymentSummary(3500, [{ amount: 4000 }]).due).toBe(0);
  });

  test("нулевая сумма — это не «оплачено», а несобранный расчёт", () => {
    expect(paymentSummary(0, [])).toEqual({
      paid: 0,
      due: 0,
      state: "unpaid",
      label: "Сумму уточняем",
    });
  });
});
