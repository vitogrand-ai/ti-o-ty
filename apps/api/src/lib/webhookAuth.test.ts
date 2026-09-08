import { describe, expect, test } from "bun:test";
import {
  checkWebhookSecret,
  safeEqual,
  verifyMetaSignature,
} from "./webhookAuth";

describe("safeEqual", () => {
  test("одинаковые строки → true", () => {
    expect(safeEqual("secret-123", "secret-123")).toBe(true);
  });

  test("разные строки одинаковой длины → false", () => {
    expect(safeEqual("secret-123", "secret-124")).toBe(false);
  });

  test("разная длина → false (без исключения)", () => {
    expect(safeEqual("short", "muuuuch-longer")).toBe(false);
  });

  test("две пустые строки → true", () => {
    expect(safeEqual("", "")).toBe(true);
  });
});

describe("checkWebhookSecret (fail-closed)", () => {
  test("секрет не настроен в окружении → отказ", () => {
    expect(checkWebhookSecret(undefined, "что-угодно")).toBe(false);
  });

  test("в запросе секрет отсутствует → отказ", () => {
    expect(checkWebhookSecret("настоящий-секрет", null)).toBe(false);
    expect(checkWebhookSecret("настоящий-секрет", undefined)).toBe(false);
  });

  test("секреты совпадают → пропуск", () => {
    expect(checkWebhookSecret("настоящий-секрет", "настоящий-секрет")).toBe(
      true,
    );
  });

  test("секреты различаются → отказ", () => {
    expect(checkWebhookSecret("настоящий-секрет", "поддельный")).toBe(false);
  });
});

describe("verifyMetaSignature (WhatsApp Cloud API)", () => {
  const appSecret = "test-app-secret";
  const rawBody = '{"hello":"world"}';
  // Эталон посчитан независимо (openssl/нода), а не тем же кодом — это не тавтология.
  const validSignature =
    "sha256=c3089f31e137ed0192db28b06f069b1b4e49ae9db35160a2031d142cdb418a5a";

  test("корректная подпись Meta для сырого тела → true", () => {
    expect(verifyMetaSignature(rawBody, validSignature, appSecret)).toBe(true);
  });

  test("изменённое тело → подпись не сходится → false", () => {
    expect(
      verifyMetaSignature('{"hello":"WORLD"}', validSignature, appSecret),
    ).toBe(false);
  });

  test("подделанная подпись → false", () => {
    expect(verifyMetaSignature(rawBody, "sha256=deadbeef", appSecret)).toBe(
      false,
    );
  });

  test("App Secret не задан → false (fail-closed)", () => {
    expect(verifyMetaSignature(rawBody, validSignature, undefined)).toBe(false);
  });

  test("заголовок подписи отсутствует → false", () => {
    expect(verifyMetaSignature(rawBody, null, appSecret)).toBe(false);
  });
});
