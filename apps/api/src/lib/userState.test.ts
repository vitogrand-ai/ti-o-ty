import { beforeEach, describe, expect, test } from "bun:test";
import type { Role } from "@crmbase/shared";
import {
  _resetUserStateCache,
  _setStateFetcher,
  getUserAuthState,
  invalidateUser,
  type UserAuthState,
} from "./userState";

let calls: number;
let result: UserAuthState | null;

beforeEach(() => {
  _resetUserStateCache();
  calls = 0;
  result = { active: true, role: "MANAGER" as Role, name: "Менеджер" };
  // Подменяем источник состояния — БД в unit-тестах не трогаем.
  _setStateFetcher(async () => {
    calls++;
    return result;
  });
});

describe("getUserAuthState", () => {
  test("тянет состояние из источника и кеширует (второй раз — без запроса)", async () => {
    const s1 = await getUserAuthState("u1");
    expect(s1).toEqual({ active: true, role: "MANAGER", name: "Менеджер" });
    await getUserAuthState("u1");
    expect(calls).toBe(1);
  });

  test("нет пользователя → null (тоже кешируется)", async () => {
    result = null;
    expect(await getUserAuthState("ghost")).toBeNull();
    await getUserAuthState("ghost");
    expect(calls).toBe(1);
  });

  test("invalidateUser сбрасывает кеш → повторный запрос идёт к источнику", async () => {
    await getUserAuthState("u2");
    invalidateUser("u2");
    await getUserAuthState("u2");
    expect(calls).toBe(2);
  });

  test("разные id кешируются независимо", async () => {
    await getUserAuthState("a");
    await getUserAuthState("b");
    expect(calls).toBe(2);
  });
});
