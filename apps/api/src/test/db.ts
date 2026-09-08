/**
 * Хелперы для интеграционных тестов с реальной БД.
 * Используются только когда поднят контейнер (RUN_DB_TESTS=1, см. setup-db.ts).
 */
import type { PrismaClient, Role } from "@prisma/client";
import { issueToken } from "../auth";
import { prisma } from "../db";
import { _resetLoginAttempts } from "../lib/rateLimit";
import { _resetUserStateCache } from "../lib/userState";

// Хеш пароля для синтетических пользователей считаем один раз (argon2 медленный).
let testPwHash: string | null = null;
async function testPasswordHash(): Promise<string> {
  if (!testPwHash) testPwHash = await Bun.password.hash("test-password");
  return testPwHash;
}

/**
 * Заголовок Authorization с валидным JWT для синтетического пользователя роли.
 * Пользователь РЕАЛЬНО создаётся в БД (id детерминированный по роли), т.к. requireAuth
 * сверяет active/роль с базой — токена «в воздухе» уже недостаточно.
 */
export async function authHeader(
  role: Role = "ADMIN",
  over: Partial<{ id: string; name: string; email: string }> = {},
): Promise<Record<string, string>> {
  const id = over.id ?? `test-user-${role.toLowerCase()}`;
  const name = over.name ?? "Тест";
  const email = over.email ?? `${id}@itest.local`;
  await prisma.user.upsert({
    where: { id },
    create: {
      id,
      name,
      email,
      role,
      active: true,
      passwordHash: await testPasswordHash(),
    },
    update: { name, email, role, active: true },
  });
  const token = await issueToken({ id, name, email, role });
  return { Authorization: `Bearer ${token}` };
}

/** Создаёт реального пользователя в БД с хешированным паролем (для теста логина). */
export async function seedUser(
  prisma: PrismaClient,
  opts: {
    email: string;
    password: string;
    role?: Role;
    active?: boolean;
    name?: string;
  },
) {
  return prisma.user.create({
    data: {
      email: opts.email,
      name: opts.name ?? "Сотрудник",
      role: opts.role ?? "MANAGER",
      active: opts.active ?? true,
      passwordHash: await Bun.password.hash(opts.password),
    },
  });
}

/** Полная очистка таблиц между тестами (TRUNCATE … CASCADE, сброс автоинкремента). */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "DealItem", "Payment", "Deal", "Stage", "Pipeline", "Product", "Category", "Client", "LeadSource", "User", "AuditLog", "Conversation", "Message", "Task", "Interaction" RESTART IDENTITY CASCADE',
  );
  // Кеш состояния пользователей завязан на БД — чистим вместе с ней.
  _resetUserStateCache();
  // И счётчик попыток логина — чтобы неудачи не копились между тестами.
  _resetLoginAttempts();
}

/** Базовый набор: воронка с этапами, категория, клиент, две позиции каталога. */
export async function seedBase(prisma: PrismaClient) {
  const pipeline = await prisma.pipeline.create({
    data: {
      name: "Продажи",
      isDefault: true,
      stages: {
        create: [
          { name: "Новая", kind: "OPEN", position: 0 },
          { name: "В работе", kind: "OPEN", position: 1 },
          { name: "Выиграна", kind: "WON", position: 100 },
          { name: "Проиграна", kind: "LOST", position: 101 },
        ],
      },
    },
    include: { stages: true },
  });
  const stages = Object.fromEntries(
    pipeline.stages.map((s) => [s.kind === "OPEN" ? s.name : s.kind, s]),
  );
  const category = await prisma.category.create({
    data: { name: "Услуги", slug: "uslugi" },
  });
  const client = await prisma.client.create({ data: { name: "Тест-клиент" } });
  const productA = await prisma.product.create({
    data: {
      name: "Консультация",
      sku: "PR-A",
      type: "SERVICE",
      price: 1000,
      categoryId: category.id,
    },
  });
  const productB = await prisma.product.create({
    data: {
      name: "Товар",
      sku: "PR-B",
      type: "PRODUCT",
      price: 500,
      categoryId: category.id,
    },
  });
  return {
    pipeline,
    stages,
    categoryId: category.id,
    clientId: client.id,
    productA,
    productB,
  };
}
