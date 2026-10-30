import type { Role } from "@crmbase/shared";
import type { MiddlewareHandler } from "hono";
import { sign, verify } from "hono/jwt";
import { getUserAuthState } from "./lib/userState";

// Секрет подписи JWT. В проде обязателен длинный случайный — иначе токены подделываемы.
// Поэтому без заданного JWT_SECRET продакшен-процесс не стартует (fail-fast).
const rawSecret = process.env.JWT_SECRET;
if (
  process.env.NODE_ENV === "production" &&
  (!rawSecret || rawSecret.length < 16)
) {
  throw new Error(
    "JWT_SECRET не задан или слишком короткий. Задайте длинную случайную строку " +
      "(минимум 16 символов) в окружении — без неё прод запускать небезопасно.",
  );
}
export const JWT_SECRET = rawSecret ?? "crm-base-dev-secret-change-me";
const TOKEN_TTL_SEC = 60 * 60 * 12; // 12 часов

export interface AuthUser {
  sub: string; // id пользователя
  name: string;
  email: string;
  role: Role;
  exp: number;
}

// Типизируем переменную контекста c.get("user") / c.set("user", …)
declare module "hono" {
  interface ContextVariableMap {
    user: AuthUser;
  }
}

/** Выпускает JWT для пользователя */
export async function issueToken(user: {
  id: string;
  name: string;
  email: string;
  role: Role;
}) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
  return sign(
    { sub: user.id, name: user.name, email: user.email, role: user.role, exp },
    JWT_SECRET,
  );
}

/** Проверяет подпись/срок JWT (без обращения к БД). Возвращает payload или null. */
export async function verifyToken(token: string): Promise<AuthUser | null> {
  try {
    return (await verify(token, JWT_SECRET, "HS256")) as unknown as AuthUser;
  } catch {
    return null;
  }
}

/**
 * Требует валидный Bearer-токен И актуального пользователя в БД.
 * Помимо проверки подписи сверяет active/роль по БД (через короткий кеш), чтобы
 * блокировка и смена роли действовали сразу, а не до конца срока токена.
 * В контекст кладёт пользователя с АКТУАЛЬНОЙ ролью и именем из БД.
 */
export const requireAuth: MiddlewareHandler = async (c, next) => {
  const header = c.req.header("Authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return c.json({ error: "Требуется авторизация" }, 401);

  const payload = await verifyToken(token);
  if (!payload) return c.json({ error: "Сессия истекла, войдите заново" }, 401);

  const state = await getUserAuthState(payload.sub);
  if (!state) return c.json({ error: "Учётная запись недоступна" }, 401);
  if (!state.active) {
    return c.json({ error: "Учётная запись заблокирована" }, 403);
  }

  // Роль и имя — из БД (свежие), остальное из токена.
  c.set("user", { ...payload, role: state.role, name: state.name });
  await next();
};

/** Ограничивает доступ по роли (например, только ADMIN) */
export function requireRole(...roles: Role[]): MiddlewareHandler {
  return async (c, next) => {
    const user = c.get("user") as AuthUser | undefined;
    if (!user || !roles.includes(user.role)) {
      return c.json({ error: "Недостаточно прав для этого действия" }, 403);
    }
    await next();
  };
}

/**
 * Доступ для управляющих ролей — большинство разделов в ROLE_ACCESS:
 * сделки, клиенты, каталог, источники, диалоги, аналитика и т.п.
 */
export const requireManager = requireRole("ADMIN", "DIRECTOR", "MANAGER");

/** Доступ для всех активных сотрудников (включая роль EMPLOYEE). */
export const requireStaff = requireRole(
  "ADMIN",
  "DIRECTOR",
  "MANAGER",
  "EMPLOYEE",
);

/**
 * Доступ к разделу «Цех»: сотрудники офиса плюс мастера. Мастерам это
 * единственная открытая часть API — в сделки, клиентов и деньги их не пускаем.
 */
export const requireWorkshop = requireRole(
  "ADMIN",
  "DIRECTOR",
  "MANAGER",
  "EMPLOYEE",
  "MASTER_CLEAN",
  "MASTER_PAINT",
  "MASTER_REPAIR",
  "TECHNOLOGIST",
);
