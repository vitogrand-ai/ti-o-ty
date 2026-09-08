/**
 * Создание (или сброс) администратора — для прода, без демо-сида.
 *
 * Запуск:
 *   bun run scripts/create-admin.ts "Имя Фамилия" admin@example.ru "надёжный-пароль"
 * либо через переменные окружения:
 *   ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD
 *
 * Идемпотентно: если пользователь с таким email есть — обновит имя/роль/пароль и разблокирует.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const name = process.argv[2] ?? process.env.ADMIN_NAME;
const email = process.argv[3] ?? process.env.ADMIN_EMAIL;
const password = process.argv[4] ?? process.env.ADMIN_PASSWORD;

if (!name || !email || !password) {
  console.error(
    'Запуск: bun run scripts/create-admin.ts "Имя" email пароль\n' +
      "или задайте ADMIN_NAME / ADMIN_EMAIL / ADMIN_PASSWORD.",
  );
  process.exit(1);
}
if (password.length < 6) {
  console.error("Пароль должен быть не короче 6 символов.");
  process.exit(1);
}

const passwordHash = await Bun.password.hash(password);
const user = await prisma.user.upsert({
  where: { email },
  update: { name, role: "ADMIN", active: true, passwordHash },
  create: { name, email, role: "ADMIN", active: true, passwordHash },
});
console.log(`✅ Администратор готов: ${user.email} (id ${user.id})`);
await prisma.$disconnect();
