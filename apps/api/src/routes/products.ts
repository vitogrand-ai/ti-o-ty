import { productInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireManager, requireRole } from "../auth";
import { prisma } from "../db";
import { parsePaging } from "../lib/paging";
import { serialize } from "../lib/serialize";

export const products = new Hono();

// Каталог доступен управляющим ролям; удаление позиции — только ADMIN
products.use("*", requireAuth, requireManager);

// Список позиций каталога с фильтром по категории/типу и поиском.
// active: "false" — только скрытые, "all" — все, иначе — только активные.
products.get("/", async (c) => {
  const categoryId = c.req.query("categoryId");
  const type = c.req.query("type");
  const search = c.req.query("search")?.trim();
  const active = c.req.query("active");

  const activeWhere =
    active === "all"
      ? {}
      : active === "false"
        ? { active: false }
        : { active: true };

  const { take, skip } = parsePaging((k) => c.req.query(k), 2000);
  const data = await prisma.product.findMany({
    where: {
      categoryId: categoryId || undefined,
      ...(type === "PRODUCT" || type === "SERVICE" ? { type } : {}),
      ...activeWhere,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { sku: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    include: { category: true },
    take,
    skip,
  });
  return c.json(serialize(data));
});

products.get("/:id", async (c) => {
  const item = await prisma.product.findUnique({
    where: { id: c.req.param("id") },
    include: { category: true },
  });
  if (!item) return c.json({ error: "Позиция не найдена" }, 404);
  return c.json(serialize(item));
});

function toData(input: Record<string, any>) {
  return {
    name: input.name,
    sku: input.sku || null,
    type: input.type,
    categoryId: input.categoryId || null,
    description: input.description || null,
    price: input.price,
    unit: input.unit || null,
    active: input.active,
    imageUrl: input.imageUrl || null,
  };
}

products.post("/", zValidator("json", productInput), async (c) => {
  const created = await prisma.product.create({
    data: toData(c.req.valid("json")),
    include: { category: true },
  });
  return c.json(serialize(created), 201);
});

products.put("/:id", zValidator("json", productInput), async (c) => {
  const updated = await prisma.product.update({
    where: { id: c.req.param("id") },
    data: toData(c.req.valid("json")),
    include: { category: true },
  });
  return c.json(serialize(updated));
});

products.delete("/:id", requireRole("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const used = await prisma.dealItem.count({ where: { productId: id } });
  if (used > 0) {
    return c.json(
      { error: "Позиция используется в сделках — скройте её вместо удаления" },
      409,
    );
  }
  await prisma.product.delete({ where: { id } });
  return c.body(null, 204);
});
