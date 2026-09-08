import { beforeEach, describe, expect, test } from "bun:test";
import {
  MAX_FAILS,
  _resetHits,
  _resetLoginAttempts,
  clearLoginAttempts,
  allowHit,
  clientIp,
  loginLockRetryMs,
  recordLoginFailure,
} from "./rateLimit";

beforeEach(() => _resetLoginAttempts());

describe("clientIp", () => {
  test("X-Real-IP — основной источник, перекрывает X-Forwarded-For", () => {
    const ip = clientIp((h) => {
      if (h === "x-real-ip") return "198.51.100.9";
      if (h === "x-forwarded-for") return "6.6.6.6, 203.0.113.7"; // подделка
      return undefined;
    });
    expect(ip).toBe("198.51.100.9");
  });

  test("без X-Real-IP берёт ПОСЛЕДНИЙ адрес X-Forwarded-For (его дописал прокси)", () => {
    const ip = clientIp((h) =>
      h === "x-forwarded-for" ? "203.0.113.7, 10.0.0.1" : undefined,
    );
    expect(ip).toBe("10.0.0.1");
  });

  test("спуфинг первого элемента X-Forwarded-For не влияет на ключ лимита", () => {
    // Клиент подделал первый адрес; nginx дописал реальный IP в конец.
    const ip = clientIp((h) =>
      h === "x-forwarded-for" ? "1.2.3.4, 203.0.113.7" : undefined,
    );
    expect(ip).toBe("203.0.113.7");
  });

  test("без заголовков → unknown", () => {
    expect(clientIp(() => undefined)).toBe("unknown");
  });
});

describe("защита логина от перебора", () => {
  test("свежий ключ не заблокирован", () => {
    expect(loginLockRetryMs("ip1")).toBe(0);
  });

  test("до порога — не блокирует", () => {
    for (let i = 0; i < MAX_FAILS - 1; i++) recordLoginFailure("ip1");
    expect(loginLockRetryMs("ip1")).toBe(0);
  });

  test("на пороге неудач — блокирует", () => {
    for (let i = 0; i < MAX_FAILS; i++) recordLoginFailure("ip1");
    expect(loginLockRetryMs("ip1")).toBeGreaterThan(0);
  });

  test("успешный вход сбрасывает счётчик", () => {
    for (let i = 0; i < MAX_FAILS; i++) recordLoginFailure("ip1");
    clearLoginAttempts("ip1");
    expect(loginLockRetryMs("ip1")).toBe(0);
  });

  test("блокировка не затрагивает другой IP", () => {
    for (let i = 0; i < MAX_FAILS; i++) recordLoginFailure("ip1");
    expect(loginLockRetryMs("ip2")).toBe(0);
  });
});

describe("allowHit — счётчик обращений публичных роутов", () => {
  beforeEach(() => _resetHits());

  test("в пределах лимита пропускает, после — отбивает", () => {
    for (let i = 0; i < 3; i++) {
      expect(allowHit("lead:1.2.3.4", 3, 60_000)).toBe(true);
    }
    expect(allowHit("lead:1.2.3.4", 3, 60_000)).toBe(false);
  });

  test("окно истекло — счётчик начинается заново", () => {
    const t0 = 1_000_000;
    expect(allowHit("lead:ip", 1, 60_000, t0)).toBe(true);
    expect(allowHit("lead:ip", 1, 60_000, t0 + 30_000)).toBe(false);
    expect(allowHit("lead:ip", 1, 60_000, t0 + 61_000)).toBe(true);
  });

  test("ключи независимы: спам с одного адреса не блокирует другой", () => {
    expect(allowHit("lead:a", 1, 60_000)).toBe(true);
    expect(allowHit("lead:a", 1, 60_000)).toBe(false);
    expect(allowHit("lead:b", 1, 60_000)).toBe(true);
  });
});
