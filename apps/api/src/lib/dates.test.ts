import { describe, expect, test } from "bun:test";
import { parsePeriodDate } from "./dates";

// Тесты рассчитаны на дефолтное смещение МСК (+03:00).
describe("parsePeriodDate", () => {
  test("дата-без-времени → начало дня в МСК (UTC −3 часа)", () => {
    expect(parsePeriodDate("2026-06-01")?.toISOString()).toBe(
      "2026-05-31T21:00:00.000Z",
    );
  });

  test("дата со временем без таймзоны → трактуется как МСК", () => {
    expect(parsePeriodDate("2026-06-30T23:59:59")?.toISOString()).toBe(
      "2026-06-30T20:59:59.000Z",
    );
  });

  test("строка с Z берётся как есть (UTC)", () => {
    expect(parsePeriodDate("2026-06-15T12:00:00Z")?.toISOString()).toBe(
      "2026-06-15T12:00:00.000Z",
    );
  });

  test("строка с явным смещением берётся как есть", () => {
    expect(parsePeriodDate("2026-06-15T12:00:00+05:00")?.toISOString()).toBe(
      "2026-06-15T07:00:00.000Z",
    );
  });

  test("пусто/undefined → undefined", () => {
    expect(parsePeriodDate(undefined)).toBeUndefined();
    expect(parsePeriodDate("")).toBeUndefined();
    expect(parsePeriodDate("   ")).toBeUndefined();
  });

  test("невалидная строка → undefined", () => {
    expect(parsePeriodDate("не дата")).toBeUndefined();
  });
});
