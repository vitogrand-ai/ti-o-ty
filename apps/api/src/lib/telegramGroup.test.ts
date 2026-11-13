import { expect, test } from "bun:test";
import { isTelegramGroup, telegramGroupIdReply } from "./telegramGroup";

test("команда возвращает точный ID группы", () => {
  expect(
    telegramGroupIdReply(
      { id: -1001234567890, type: "supergroup" },
      "/chatid@ti_o_ty_bot",
    ),
  ).toContain("-1001234567890");
  expect(
    telegramGroupIdReply({ id: -123, type: "group" }, "/chatid"),
  ).toContain("-123");
});
test("команда не отвечает в личке и не перехватывает команды других ботов", () => {
  expect(
    telegramGroupIdReply({ id: 123, type: "private" }, "/chatid"),
  ).toBeNull();
  expect(
    telegramGroupIdReply(
      { id: -100123, type: "supergroup" },
      "/chatid@another_bot",
    ),
  ).toBeNull();
  expect(
    telegramGroupIdReply({ id: -100123, type: "supergroup" }, "Готов заказ"),
  ).toBeNull();
  expect(isTelegramGroup({ id: -100123, type: "supergroup" })).toBe(true);
});
