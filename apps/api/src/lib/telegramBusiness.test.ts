import { describe, expect, test } from "bun:test";
import {
  businessDirection,
  businessReplyAvailability,
  businessSendError,
  isBusinessPeerInvalid,
  TELEGRAM_REPLY_WINDOW_MESSAGE,
} from "./telegramBusiness";

describe("businessDirection", () => {
  const chat = { id: 100, type: "private" };

  test("клиент пишет в личку — входящее", () => {
    expect(businessDirection({ from: { id: 100 }, chat }, null)).toBe("IN");
  });

  test("владелец отвечает с телефона — исходящее даже без ownerId", () => {
    expect(businessDirection({ from: { id: 7 }, chat }, null)).toBe("OUT");
  });

  test("известный владелец — исходящее в любом чате", () => {
    expect(
      businessDirection({ from: { id: 7 }, chat: { id: 5, type: "group" } }, 7),
    ).toBe("OUT");
  });

  test("без автора — входящее", () => {
    expect(businessDirection({ chat }, null)).toBe("IN");
    expect(businessDirection(null, null)).toBe("IN");
  });
});

describe("businessReplyAvailability", () => {
  const incoming = new Date("2026-12-03T10:00:00Z");
  const limit = incoming.getTime() + 24 * 60 * 60 * 1000;

  test("новое сообщение клиента открывает срок ответа", () => {
    expect(businessReplyAvailability(incoming, limit - 1).allowed).toBe(true);
    expect(businessReplyAvailability(incoming, limit - 1).reason).toBeNull();
  });

  test("ровно через 24 часа ответ закрывается", () => {
    expect(businessReplyAvailability(incoming, limit)).toEqual({
      allowed: false,
      reason: TELEGRAM_REPLY_WINDOW_MESSAGE,
      expiresAt: "2026-12-04T10:00:00.000Z",
    });
  });

  test("без сообщения клиента срок ответа не открыт", () => {
    expect(businessReplyAvailability(null, limit).allowed).toBe(false);
    expect(
      businessReplyAvailability(new Date("invalid"), limit).expiresAt,
    ).toBeNull();
  });

  test("ошибка срока ответа получает понятное объяснение", () => {
    expect(
      businessSendError(new Error("400 BUSINESS_PEER_USAGE_MISSING")).message,
    ).toBe(TELEGRAM_REPLY_WINDOW_MESSAGE);
    const other = new Error("BUSINESS_PEER_INVALID");
    expect(businessSendError(other)).toBe(other);
    expect(businessSendError("network").message).toBe("network");
  });
});

describe("isBusinessPeerInvalid", () => {
  test("узнаёт отказ Telegram по коду", () => {
    expect(
      isBusinessPeerInvalid(
        new Error(
          "Telegram sendMessage: 400 Bad Request: BUSINESS_PEER_INVALID",
        ),
      ),
    ).toBe(true);
    expect(isBusinessPeerInvalid(new Error("Forbidden"))).toBe(false);
  });
});
