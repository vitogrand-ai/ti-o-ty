/**
 * Учёт расходов (помесячно): статья + сумма, необязательная привязка
 * рекламной траты к источнику привлечения — она питает метрики окупаемости
 * рекламы (/analytics/marketing). Доступ — как к «Финансам»: ADMIN/DIRECTOR.
 */
import { zValidator } from "@hono/zod-validator";
import { expenseInput } from "@crmbase/shared";
import { Hono } from "hono";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const expenses = new Hono();

expenses.use("*", requireAuth, requireRole("ADMIN", "DIRECTOR"));

// Список: ?from/?to — даты или «ГГГГ-ММ», сравнение по месяцу периода
expenses.get("/", async (c) => {
  const fromYM = c.req.query("from")?.slice(0, 7);
  const toYM = c.req.query("to")?.slice(0, 7);
  const data = await prisma.expense.findMany({
    where:
      fromYM || toYM
        ? {
            period: {
              ...(fromYM ? { gte: fromYM } : {}),
              ...(toYM ? { lte: toYM } : {}),
            },
          }
        : undefined,
    orderBy: [{ period: "desc" }, { createdAt: "desc" }],
    take: 200,
    include: { source: { select: { id: true, name: true, color: true } } },
  });
  return c.json(serialize(data));
});

/**
 * Крупнейшие статьи расходов за период (доработка 6, п. 8) — тот же блок,
 * что в VIVA RENT. Считаем в БД: список расходов на экране обрезан лимитом,
 * а сводка должна учитывать все строки периода.
 */
expenses.get("/by-category", async (c) => {
  const fromYM = c.req.query("from")?.slice(0, 7);
  const toYM = c.req.query("to")?.slice(0, 7);
  const rows = await prisma.expense.groupBy({
    by: ["category"],
    where:
      fromYM || toYM
        ? {
            period: {
              ...(fromYM ? { gte: fromYM } : {}),
              ...(toYM ? { lte: toYM } : {}),
            },
          }
        : undefined,
    _sum: { amount: true },
    _count: { _all: true },
  });

  const data = rows
    .map((r) => ({
      category: r.category,
      amount: r._sum.amount?.toNumber() ?? 0,
      count: r._count._all,
    }))
    .sort((a, b) => b.amount - a.amount);

  return c.json({
    rows: data,
    total: Math.round(data.reduce((acc, r) => acc + r.amount, 0) * 100) / 100,
  });
});

expenses.post("/", zValidator("json", expenseInput), async (c) => {
  const input = c.req.valid("json");
  const created = await prisma.expense.create({
    data: {
      period: input.period,
      category: input.category,
      amount: input.amount,
      note: input.note || null,
      sourceId: input.sourceId || null,
    },
    include: { source: { select: { id: true, name: true, color: true } } },
  });
  return c.json(serialize(created), 201);
});

expenses.delete("/:id", async (c) => {
  await prisma.expense.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
