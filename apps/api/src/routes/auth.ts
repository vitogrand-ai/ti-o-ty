import { loginInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { type AuthUser, issueToken, requireAuth } from "../auth";
import { prisma } from "../db";
import {
  clearLoginAttempts,
  clientIp,
  loginLockRetryMs,
  recordLoginFailure,
} from "../lib/rateLimit";

export const auth = new Hono();

// Заглушка-хеш для защиты от timing-атаки: если пользователя нет, всё равно
// выполняем verify той же стоимости — чтобы по времени ответа нельзя было
// отличить «нет такого email» от «неверный пароль». Считаем лениво один раз.
let dummyHash: string | null = null;
async function getDummyHash(): Promise<string> {
  if (!dummyHash) dummyHash = await Bun.password.hash("timing-dummy-password");
  return dummyHash;
}

// Вход по email/паролю. Защищён от перебора: после серии неудач с одного IP —
// временная блокировка (429). Успешный вход счётчик сбрасывает.
auth.post("/login", zValidator("json", loginInput), async (c) => {
  const ip = clientIp((h) => c.req.header(h));
  const lockMs = loginLockRetryMs(ip);
  if (lockMs > 0) {
    c.header("Retry-After", String(Math.ceil(lockMs / 1000)));
    return c.json(
      { error: "Слишком много попыток входа. Попробуйте позже." },
      429,
    );
  }

  const { email, password } = c.req.valid("json");
  const user = await prisma.user.findUnique({ where: { email } });
  // verify выполняем всегда (для несуществующего email — против заглушки),
  // чтобы время ответа не выдавало наличие учётной записи.
  const ok = await Bun.password.verify(
    password,
    user?.passwordHash ?? (await getDummyHash()),
  );
  if (!user || !ok) {
    recordLoginFailure(ip);
    return c.json({ error: "Неверный email или пароль" }, 401);
  }
  if (!user.active) {
    // Верный пароль у заблокированной учётки — это не перебор, счётчик не трогаем.
    return c.json({ error: "Учётная запись заблокирована" }, 403);
  }
  clearLoginAttempts(ip);
  const token = await issueToken(user);
  return c.json({
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
});

// Текущий пользователь по токену
auth.get("/me", requireAuth, (c) => {
  const u = c.get("user") as AuthUser;
  return c.json({ id: u.sub, name: u.name, email: u.email, role: u.role });
});
