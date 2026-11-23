// Запускается вручную на сервере. Не запускает фоновые задачи и не отправляет сообщения.
import { createApp } from "../apps/api/src/app";
import { issueToken } from "../apps/api/src/auth";
import { prisma } from "../apps/api/src/db";

const app = createApp();
globalThis.fetch = (() => {
  throw new Error("Внешние запросы запрещены при проверке выпуска");
}) as typeof fetch;
const admin = await prisma.user.findFirstOrThrow({
  where: { active: true, role: { in: ["ADMIN", "DIRECTOR"] } },
  select: { id: true, name: true, email: true, role: true },
});
const token = await issueToken(admin);
const checks: Record<string, number> = {};
for (const path of [
  "/health", "/health/ready", "/api/auth/me", "/api/clients?limit=1",
  "/api/deals?limit=1", "/api/analytics/summary", "/api/partners?kind=WORKSHOP",
  "/api/revision9/shifts", "/api/revision9/notifications", "/api/delivery",
  "/api/revision8/albums", "/api/customer-care/settings",
]) {
  const response = await app.request(path, { headers: { Authorization: `Bearer ${token}` } });
  checks[path] = response.status;
  await response.arrayBuffer();
  if (response.status !== 200) throw new Error(`Проверка ${path}: ${response.status}`);
}
const anonymous = await app.request("/api/clients");
if (anonymous.status !== 401) throw new Error("Нарушена защита данных клиентов");
console.log(JSON.stringify({ checks, anonymous: 401, workersStarted: false }));
await prisma.$disconnect();
