import { categoryInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireManager, requireRole } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const categories = new Hono();

// Категории доступны управляющим ролям; удаление — только ADMIN
categories.use("*", requireAuth, requireManager);

// Список категорий с количеством активных позиций каталога.
categories.get("/", async (c) => {
  const data = await prisma.category.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: { select: { products: { where: { active: true } } } },
    },
  });
  return c.json(serialize(data));
});

categories.post("/", zValidator("json", categoryInput), async (c) => {
  const input = c.req.valid("json");
  const created = await prisma.category.create({
    data: { ...input, description: input.description || null },
  });
  return c.json(serialize(created), 201);
});

categories.put("/:id", zValidator("json", categoryInput), async (c) => {
  const input = c.req.valid("json");
  const updated = await prisma.category.update({
    where: { id: c.req.param("id") },
    data: { ...input, description: input.description || null },
  });
  return c.json(serialize(updated));
});

categories.delete("/:id", requireRole("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const count = await prisma.product.count({ where: { categoryId: id } });
  if (count > 0) {
    return c.json({ error: "Нельзя удалить категорию с позициями" }, 409);
  }
  await prisma.category.delete({ where: { id } });
  return c.body(null, 204);
});
