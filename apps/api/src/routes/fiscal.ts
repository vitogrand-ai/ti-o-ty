/**
 * Онлайн-касса (54-ФЗ) — доработка 7, п. 3. Журнал чеков, параметры кассы
 * и ручной пробив/повтор/опрос статуса.
 *
 * Раздел закрыт флагом модуля (`requireFeature("fiscal")`) и ролью — деньги
 * и реквизиты оператора видят только ADMIN/DIRECTOR, как «Финансы». Смена
 * параметров кассы (провайдер, СНО, автопробитие) — только ADMIN: это
 * решение уровня «как компания работает с ФНС», а не операционка менеджера.
 */
import { zValidator } from "@hono/zod-validator";
import { SETTING_KEYS, fiscalSettings } from "@crmbase/shared";
import type { Prisma } from "@prisma/client";
import type { FiscalStatus } from "@prisma/client";
import { Hono } from "hono";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth";
import { atolConfigured } from "../connectors/atol";
import { prisma } from "../db";
import { requireFeature } from "../lib/features";
import {
  createReceipt,
  getFiscalSettings,
  refreshReceipt,
  sendReceipt,
} from "../lib/fiscal";
import { parsePaging } from "../lib/paging";
import { serialize } from "../lib/serialize";

export const fiscal = new Hono();

// Порядок важен: сначала кто ты, потом существует ли раздел, потом что тебе можно.
fiscal.use(
  "*",
  requireAuth,
  requireFeature("fiscal"),
  requireRole("ADMIN", "DIRECTOR"),
);

const FISCAL_STATUSES: FiscalStatus[] = ["DRAFT", "PENDING", "DONE", "ERROR"];

/**
 * Чужую ошибку lib/fiscal.ts превращаем в HTTP-ответ: «не найдено» — 404,
 * остальное (бизнес-конфликт вроде «чек уже пробит») — 409 с текстом как есть.
 */
function fail(err: unknown): { message: string; status: 404 | 409 } {
  const message =
    err instanceof Error ? err.message : "Не удалось выполнить операцию";
  return { message, status: message.includes("не найден") ? 404 : 409 };
}

// Журнал чеков: фильтры по периоду создания, статусу и заказу.
fiscal.get("/", async (c) => {
  const { take, skip } = parsePaging(c.req.query);
  const from = c.req.query("from");
  const to = c.req.query("to");
  const statusParam = c.req.query("status");
  const dealId = c.req.query("dealId");

  const status =
    statusParam && FISCAL_STATUSES.includes(statusParam as FiscalStatus)
      ? (statusParam as FiscalStatus)
      : undefined;

  const where: Prisma.FiscalReceiptWhereInput = {
    ...(status ? { status } : {}),
    ...(dealId ? { dealId } : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(`${to}T23:59:59.999`) } : {}),
          },
        }
      : {}),
  };

  const [data, total] = await Promise.all([
    prisma.fiscalReceipt.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: {
        deal: {
          select: {
            number: true,
            title: true,
            client: { select: { name: true } },
          },
        },
      },
    }),
    prisma.fiscalReceipt.count({ where }),
  ]);

  return c.json({ data: serialize(data), total });
});

// Готовность модуля — плашка в интерфейсе: провайдер, ключи, сколько чеков висит.
fiscal.get("/status", async (c) => {
  const settings = await getFiscalSettings();
  const [errorCount, pendingCount] = await Promise.all([
    prisma.fiscalReceipt.count({ where: { status: "ERROR" } }),
    prisma.fiscalReceipt.count({ where: { status: "PENDING" } }),
  ]);
  return c.json({
    provider: settings.provider,
    atolConfigured: atolConfigured(),
    errorCount,
    pendingCount,
  });
});

fiscal.get("/settings", async (c) => {
  return c.json(await getFiscalSettings());
});

fiscal.put(
  "/settings",
  requireRole("ADMIN"),
  zValidator("json", fiscalSettings),
  async (c) => {
    const value = c.req.valid("json");
    await prisma.setting.upsert({
      where: { key: SETTING_KEYS.fiscal },
      create: { key: SETTING_KEYS.fiscal, value },
      update: { value },
    });
    return c.json(value);
  },
);

const receiptInput = z.object({
  paymentId: z.string().min(1).optional(),
  kind: z.enum(["SELL", "SELL_REFUND"]).default("SELL"),
});

// Пробить чек по заказу: на конкретную оплату либо на весь остаток к оплате.
fiscal.post(
  "/deals/:id/receipt",
  zValidator("json", receiptInput),
  async (c) => {
    const dealId = c.req.param("id");
    const { paymentId, kind } = c.req.valid("json");
    const user = c.get("user");

    try {
      const receipt = await createReceipt({
        dealId,
        paymentId,
        kind,
        author: user.name,
      });
      return c.json(serialize(receipt), 201);
    } catch (err) {
      const { message, status } = fail(err);
      return c.json({ error: message }, status);
    }
  },
);

fiscal.post("/:id/retry", async (c) => {
  try {
    const receipt = await sendReceipt(c.req.param("id"));
    return c.json(serialize(receipt));
  } catch (err) {
    const { message, status } = fail(err);
    return c.json({ error: message }, status);
  }
});

fiscal.post("/:id/refresh", async (c) => {
  try {
    const receipt = await refreshReceipt(c.req.param("id"));
    return c.json(serialize(receipt));
  } catch (err) {
    const { message, status } = fail(err);
    return c.json({ error: message }, status);
  }
});

fiscal.get("/:id", async (c) => {
  const receipt = await prisma.fiscalReceipt.findUnique({
    where: { id: c.req.param("id") },
    include: {
      deal: {
        select: {
          number: true,
          title: true,
          client: { select: { name: true } },
        },
      },
    },
  });
  if (!receipt) return c.json({ error: "Чек не найден" }, 404);
  return c.json(serialize(receipt));
});
