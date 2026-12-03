import { expect, test } from "bun:test";
import {
  intakeResult,
  intakeStarted,
  messengerHealth,
  setMessengerHealth,
  wazzupStateAction,
} from "./messengerHealth";

test("просроченная проверка не показывает работающий канал", () => {
  const now = Date.now();
  setMessengerHealth("WHATSAPP", {
    status: "ok",
    checkedAt: new Date(now - 181_000).toISOString(),
    issue: "",
    action: "",
  });
  expect(messengerHealth("WHATSAPP", now)?.status).toBe("error");
});

test("ошибка приёма остаётся видимой при доступном API", () => {
  intakeStarted("TELEGRAM");
  setMessengerHealth("TELEGRAM", {
    status: "ok",
    checkedAt: new Date().toISOString(),
    issue: "",
    action: "",
  });
  intakeResult("TELEGRAM", false);
  expect(messengerHealth("TELEGRAM")?.issue).toBe("Сбой приёма сообщений");
  intakeResult("TELEGRAM", true);
  expect(messengerHealth("TELEGRAM")?.status).toBe("ok");
});

test("зависший опрос обнаруживается без входящих сообщений", () => {
  const now = Date.now();
  intakeStarted("MAX");
  setMessengerHealth("MAX", {
    status: "ok",
    checkedAt: new Date(now).toISOString(),
    issue: "",
    action: "",
  });
  expect(messengerHealth("MAX", now + 121_000)?.status).toBe("error");
});

test("оператор получает отдельные действия для оплаты, QR и блокировки", () => {
  expect(wazzupStateAction("notEnoughMoney")).toContain("оплату");
  expect(wazzupStateAction("qridle")).toContain("QR-код");
  expect(wazzupStateAction("blocked")).toContain("блокировку");
});
