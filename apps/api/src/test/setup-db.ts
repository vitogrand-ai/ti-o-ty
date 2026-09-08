/**
 * Глобальный preload для интеграционных тестов с реальной БД.
 *
 * Подключается через bunfig.toml (preload) и запускается ДО загрузки тест-файлов.
 * Это важно: db.ts создаёт singleton PrismaClient в момент импорта, читая
 * DATABASE_URL. Если поднять контейнер позже (в beforeAll), клиент уже закеширован
 * со старым URL. Поэтому контейнер стартует здесь, до любого import "../db".
 *
 * Без RUN_DB_TESTS=1 preload ничего не делает — обычные unit-тесты Docker не требуют.
 */
import { afterAll } from "bun:test";

if (process.env.RUN_DB_TESTS) {
  const { PostgreSqlContainer } = await import("@testcontainers/postgresql");

  const apiRoot = `${import.meta.dir}/../..`;

  const container = await new PostgreSqlContainer("postgres:16-alpine").start();
  const url = container.getConnectionUri();
  process.env.DATABASE_URL = url;

  // Накатываем схему напрямую из schema.prisma (без истории миграций — для тестов быстрее).
  const push = Bun.spawnSync(
    [
      "bun",
      "x",
      "prisma",
      "db",
      "push",
      "--skip-generate",
      "--accept-data-loss",
    ],
    {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: url },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (push.exitCode !== 0) {
    await container.stop();
    throw new Error(
      `prisma db push не удался:\n${push.stderr.toString()}\n${push.stdout.toString()}`,
    );
  }

  // Глобальный teardown: гасим контейнер после всех тестов прогона.
  afterAll(async () => {
    await container.stop();
  });
}
