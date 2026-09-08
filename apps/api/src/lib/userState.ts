/**
 * Актуальное состояние доступа пользователя (active + роль) из БД — для проверки
 * на каждом авторизованном запросе. Нужно, чтобы блокировка (active=false) или
 * смена роли действовали СРАЗУ, а не спустя 12 часов до истечения JWT.
 *
 * Чтобы не бить в БД на каждый запрос, состояние кешируется на короткий TTL.
 * При изменении/блокировке/удалении пользователя роут users вызывает
 * invalidateUser(id) — тогда эффект мгновенный. Даже без инвалидации максимальная
 * задержка ограничена TTL (секунды), а не сроком жизни токена.
 */
import type { Role } from "@crmbase/shared";
import { prisma } from "../db";

export interface UserAuthState {
  active: boolean;
  role: Role;
  name: string;
}

/** Короткий TTL кеша (мс). Компромисс «нагрузка на БД ↔ задержка отзыва доступа». */
export const USER_STATE_TTL_MS = 15_000;

interface Cached {
  t: number;
  v: UserAuthState | null;
}
const cache = new Map<string, Cached>();

/** Загрузка состояния из БД. Вынесена, чтобы в unit-тестах подменять её без БД. */
async function fetchFromDb(id: string): Promise<UserAuthState | null> {
  const u = await prisma.user.findUnique({
    where: { id },
    select: { active: true, role: true, name: true },
  });
  return u ? { active: u.active, role: u.role as Role, name: u.name } : null;
}

let fetchState: (id: string) => Promise<UserAuthState | null> = fetchFromDb;

/**
 * Состояние доступа пользователя (из кеша или БД). null — пользователя нет в БД
 * (удалён): доступ по такому токену выдавать нельзя.
 */
export async function getUserAuthState(
  id: string,
): Promise<UserAuthState | null> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.t < USER_STATE_TTL_MS) return hit.v;

  const v = await fetchState(id);
  cache.set(id, { t: Date.now(), v });
  return v;
}

/** Сбрасывает кеш для пользователя — вызывать при блокировке/смене роли/удалении. */
export function invalidateUser(id: string): void {
  cache.delete(id);
}

/** Только для тестов: полностью очистить кеш. */
export function _resetUserStateCache(): void {
  cache.clear();
}

/** Только для тестов: подменить источник состояния (обходя БД). */
export function _setStateFetcher(
  f: (id: string) => Promise<UserAuthState | null>,
): void {
  fetchState = f;
}
