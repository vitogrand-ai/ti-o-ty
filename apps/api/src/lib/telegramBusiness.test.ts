import { describe, expect, test } from "bun:test";
import { businessDirection, isBusinessPeerInvalid } from "./telegramBusiness";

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
