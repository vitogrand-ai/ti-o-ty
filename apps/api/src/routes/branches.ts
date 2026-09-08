/**
 * Филиалы — точки приёма (доработка 7, п. 10).
 *
 * Привязка заказов и расходов к филиалу необязательна: пока филиалов нет,
 * поле пустое и всё работает как раньше. Это и есть условие безопасного
 * включения — сеть из одной точки не должна ничего замечать.
 */
import { branchInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireManager, requireRole } from "../auth";
import { prisma } from "../db";
import { requireFeature } from "../lib/features";
import { serialize } from "../lib/serialize";

export const branches = new Hono();

branches.use("*", requireAuth, requireFeature("branches"));

/**
 * Список филиалов со счётчиком заказов. Читать может менеджер: фильтр «по
 * филиалу» нужен ему в сделках, а не только руководству.
 */
branches.get("/", requireManager, async (c) => {
  const rows = await prisma.branch.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: { _count: { select: { deals: true, users: true } } },
  });
  return c.json(serialize(rows));
});

branches.post(
  "/",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", branchInput),
  async (c) => {
    const input = c.req.valid("json");
    const created = await prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({
        data: {
          name: input.name,
          code: input.code,
          address: input.address || null,
          phone: input.phone || null,
          active: input.active,
          isDefault: input.isDefault,
        },
      });
      // Филиал по умолчанию ровно один: назначение нового снимает флаг со
      // старого, иначе новые заказы попадали бы в случайную точку.
      if (input.isDefault) {
        await tx.branch.updateMany({
          where: { id: { not: branch.id } },
          data: { isDefault: false },
        });
      }
      return branch;
    });
    return c.json(serialize(created), 201);
  },
);

branches.put(
  "/:id",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", branchInput),
  async (c) => {
    const id = c.req.param("id");
    const input = c.req.valid("json");
    const updated = await prisma.$transaction(async (tx) => {
      const branch = await tx.branch.update({
        where: { id },
        data: {
          name: input.name,
          code: input.code,
          address: input.address || null,
          phone: input.phone || null,
          active: input.active,
          isDefault: input.isDefault,
        },
      });
      if (input.isDefault) {
        await tx.branch.updateMany({
          where: { id: { not: id } },
          data: { isDefault: false },
        });
      }
      return branch;
    });
    return c.json(serialize(updated));
  },
);

/**
 * Удаление. Филиал с заказами не удаляем: ссылка обнулилась бы, и выручка
 * прошлых месяцев перестала бы сходиться по точкам. Предлагаем выключить.
 */
branches.delete("/:id", requireRole("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const used = await prisma.deal.count({ where: { branchId: id } });
  if (used > 0) {
    return c.json(
      {
        error:
          `К филиалу привязано заказов: ${used}. ` +
          "Удаление сотрёт разбивку выручки по точкам — выключите филиал вместо удаления.",
      },
      409,
    );
  }
  await prisma.branch.delete({ where: { id } });
  return c.body(null, 204);
});
