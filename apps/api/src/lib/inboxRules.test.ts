import { describe, expect, it } from "bun:test";
import {
  DEAD_DAYS_DEFAULT,
  DEAD_DAYS_MAX,
  DEAD_DAYS_MIN,
  clampDeadDays,
  deadConversationWhere,
} from "./inboxRules";

describe("clampDeadDays", () => {
  it("нечисло и пусто — дефолт", () => {
    expect(clampDeadDays(undefined)).toBe(DEAD_DAYS_DEFAULT);
    expect(clampDeadDays("abc")).toBe(DEAD_DAYS_DEFAULT);
    expect(clampDeadDays(Number.NaN)).toBe(DEAD_DAYS_DEFAULT);
  });

  it("края обрезаются", () => {
    expect(clampDeadDays(0)).toBe(DEAD_DAYS_MIN);
    expect(clampDeadDays(-5)).toBe(DEAD_DAYS_MIN);
    expect(clampDeadDays(10_000)).toBe(DEAD_DAYS_MAX);
  });

  it("нормальные значения проходят как есть (в т.ч. строкой из query)", () => {
    expect(clampDeadDays(30)).toBe(30);
    expect(clampDeadDays("14")).toBe(14);
  });
});

describe("deadConversationWhere", () => {
  const now = new Date("2026-09-01T12:00:00Z");

  it("граница — ровно N дней назад", () => {
    const w = deadConversationWhere(7, now);
    expect(w.lastMessageAt.lt.toISOString()).toBe("2026-08-25T12:00:00.000Z");
  });

  it("не трогает закрытые, успешные и отложенные на будущее", () => {
    const w = deadConversationWhere(7, now);
    expect(w.closed).toBe(false);
    expect(w.leadStatus).toEqual({ not: "WON" });
    // Отсрочка в будущем не подпадает ни под одну ветку OR
    expect(w.OR).toEqual([{ snoozeUntil: null }, { snoozeUntil: { lt: now } }]);
  });
});
