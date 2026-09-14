import { describe, expect, it } from "bun:test";
import { monthKey, monthRange } from "./expenses";

describe("месяц расхода в бизнес-таймзоне", () => {
  it("полночь первого числа по МСК — уже новый месяц", () => {
    // В UTC это ещё 31 августа 21:00, но бизнес живёт в +03:00
    expect(monthKey(new Date("2026-08-31T21:00:00Z"))).toBe("2026-09");
  });

  it("конец месяца остаётся своим месяцем", () => {
    expect(monthKey(new Date("2026-09-30T20:59:59Z"))).toBe("2026-09");
  });
});

describe("границы выборки расходов", () => {
  it("интервал внутри месяца даёт один и тот же месяц с обеих сторон", () => {
    const range = monthRange({
      gte: new Date("2026-09-14T00:00:00+03:00"),
      lte: new Date("2026-09-14T23:59:59+03:00"),
    });
    expect(range).toEqual({ gte: "2026-09", lte: "2026-09" });
  });

  it("год захватывает все месяцы периода", () => {
    const range = monthRange({
      gte: new Date("2026-01-01T00:00:00+03:00"),
      lte: new Date("2026-12-31T23:59:59+03:00"),
    });
    expect(range).toEqual({ gte: "2026-01", lte: "2026-12" });
  });

  it("без границ — пусто: расходы берутся за всё время", () => {
    expect(monthRange({})).toEqual({});
  });
});
