import type { MiddlewareHandler } from "hono";
import type { AuthUser } from "./auth";
import { prisma } from "./db";

const ENTITY_LABELS: Record<string, string> = {
  deals: "Сделка",
  pipelines: "Воронка",
  products: "Товар/услуга",
  clients: "Клиент",
  categories: "Категория",
  sources: "Источник",
  users: "Пользователь",
  tasks: "Задача",
  inbox: "Диалог",
  settings: "Настройки",
  interactions: "Взаимодействие",
};

/**
 * Пишет запись в журнал для каждой успешной изменяющей операции (POST/PUT/PATCH/DELETE).
 * Запускается на /api/*: сначала пропускает запрос (next), затем по результату логирует.
 * Аудит никогда не должен ломать основной запрос — всё в try/catch.
 */
export const auditMiddleware: MiddlewareHandler = async (c, next) => {
  await next();
  try {
    const method = c.req.method;
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return;
    if (c.res.status >= 400) return;

    const path = new URL(c.req.url).pathname;
    if (path.startsWith("/api/auth")) return; // логин не аудируем
    if (path.startsWith("/api/inbox/webhook")) return; // вебхук — не действие сотрудника

    const user = c.get("user") as AuthUser | undefined;
    if (!user) return;

    const parts = path
      .replace(/^\/api\//, "")
      .split("/")
      .filter(Boolean);
    const entity = ENTITY_LABELS[parts[0]] ?? parts[0];
    let entityId: string | null = parts[1] ?? null;

    let action =
      method === "POST"
        ? "Создание"
        : method === "DELETE"
          ? "Удаление"
          : "Изменение";
    if (parts.includes("stage")) action = "Смена этапа";
    if (parts.includes("payments")) action = "Оплата";

    // Для создания вытаскиваем id из тела ответа
    if (method === "POST" && !entityId) {
      const data = await c.res
        .clone()
        .json()
        .catch(() => null);
      if (data && typeof data === "object" && "id" in data) {
        entityId = (data as { id?: string }).id ?? null;
      }
    }

    await prisma.auditLog.create({
      data: {
        userId: user.sub,
        userName: user.name,
        userRole: user.role,
        action,
        entity,
        entityId,
        method,
        path,
        status: c.res.status,
      },
    });
  } catch {
    // молча игнорируем — аудит не критичен для ответа
  }
};
