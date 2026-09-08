/**
 * Склад расходников (доработка 7, модуль 5): справочник материалов, движения
 * (приход/расход/инвентаризация), нормы списания на услуги и сводка за
 * период. Доступ — управляющие роли, удаление карточки — только ADMIN.
 * Модуль скрыт, пока флаг `materials` выключен (`requireFeature`).
 */
import {
  type MaterialInput,
  isLowStock,
  materialInput,
  materialNormInput,
  stockMoveInput,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Prisma } from "@prisma/client";
import { Hono } from "hono";
import {
  type AuthUser,
  requireAuth,
  requireManager,
  requireRole,
} from "../auth";
import { prisma } from "../db";
import { requireFeature } from "../lib/features";
import { parsePaging } from "../lib/paging";
import { serialize } from "../lib/serialize";
import { moveInclude, registerMove, stockSummary } from "../lib/stock";

export const materials = new Hono();

materials.use("*", requireAuth, requireFeature("materials"), requireManager);

// Список расходников: поиск по названию/артикулу, только заканчивающиеся, скрытые
materials.get("/", async (c) => {
  const q = c.req.query("q")?.trim();
  const low = c.req.query("low") === "1";
  const active = c.req.query("active");

  const activeWhere =
    active === "all"
      ? {}
      : active === "false"
        ? { active: false }
        : { active: true };

  const { take, skip } = parsePaging((k) => c.req.query(k), 2000);
  const rows = await prisma.material.findMany({
    where: {
      ...activeWhere,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { sku: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { name: "asc" },
    take,
    skip,
  });

  // Признак «на исходе» добавляем в ответе, а не храним в базе — он всегда
  // производный от остатка и порога и не должен рассинхронизироваться.
  const withLow = rows.map((m) => ({
    ...serialize(m),
    low: isLowStock(m.quantity.toNumber(), m.minQuantity.toNumber()),
  }));

  return c.json(low ? withLow.filter((m) => m.low) : withLow);
});

// Журнал движений: фильтры по расходнику, заказу, типу и датам
materials.get("/moves", async (c) => {
  const materialId = c.req.query("materialId");
  const dealId = c.req.query("dealId");
  const type = c.req.query("type");
  const from = c.req.query("from");
  const to = c.req.query("to");

  const { take, skip } = parsePaging((k) => c.req.query(k), 500);
  const data = await prisma.stockMove.findMany({
    where: {
      materialId: materialId || undefined,
      dealId: dealId || undefined,
      ...(type === "IN" || type === "OUT" || type === "ADJUST" ? { type } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: new Date(from) } : {}),
              ...(to ? { lte: new Date(to) } : {}),
            },
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    include: moveInclude,
    take,
    skip,
  });
  return c.json(serialize(data));
});

// Новое движение (приход/расход/инвентаризация) — остаток пересчитывается
// внутри registerMove одной транзакцией с записью в журнал.
materials.post("/moves", zValidator("json", stockMoveInput), async (c) => {
  const input = c.req.valid("json");
  const user = c.get("user") as AuthUser | undefined;
  const move = await registerMove(input, user?.name);
  return c.json(serialize(move), 201);
});

// Сводка склада за период: закупки, списания и топ расходуемых материалов
materials.get("/summary", async (c) => {
  const summary = await stockSummary(c.req.query("from"), c.req.query("to"));
  return c.json(summary);
});

// Нормы списания на услуги — можно отфильтровать по услуге или расходнику
materials.get("/norms", async (c) => {
  const productId = c.req.query("productId");
  const materialId = c.req.query("materialId");
  const data = await prisma.materialNorm.findMany({
    where: {
      productId: productId || undefined,
      materialId: materialId || undefined,
    },
    include: {
      product: { select: { id: true, name: true } },
      material: { select: { id: true, name: true, unit: true } },
    },
  });
  return c.json(serialize(data));
});

materials.post("/norms", zValidator("json", materialNormInput), async (c) => {
  const input = c.req.valid("json");
  try {
    const created = await prisma.materialNorm.create({
      data: input,
      include: {
        product: { select: { id: true, name: true } },
        material: { select: { id: true, name: true, unit: true } },
      },
    });
    return c.json(serialize(created), 201);
  } catch (err) {
    // Пара услуга+материал уже занята — понятнее сказать «отредактируйте»,
    // чем отдать общий текст «запись уже существует» из app.ts.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return c.json(
        {
          error:
            "Для этой услуги уже задана норма по этому расходнику — отредактируйте существующую вместо повторного добавления",
        },
        409,
      );
    }
    throw err;
  }
});

materials.delete("/norms/:id", async (c) => {
  await prisma.materialNorm.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});

// Карточка расходника с последними 50 движениями
materials.get("/:id", async (c) => {
  const id = c.req.param("id");
  const material = await prisma.material.findUnique({ where: { id } });
  if (!material) return c.json({ error: "Расходник не найден" }, 404);

  const moves = await prisma.stockMove.findMany({
    where: { materialId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { deal: { select: { id: true, number: true, title: true } } },
  });

  return c.json({
    ...serialize(material),
    low: isLowStock(
      material.quantity.toNumber(),
      material.minQuantity.toNumber(),
    ),
    moves: serialize(moves),
  });
});

// Остаток (quantity) сюда намеренно не входит: его меняют только движения
// (registerMove), иначе форма карточки могла бы поправить цифру в обход
// журнала — и учёт разошёлся бы с историей приходов/расходов.
function toMaterialData(input: MaterialInput) {
  return {
    name: input.name,
    sku: input.sku || null,
    unit: input.unit,
    minQuantity: input.minQuantity,
    price: input.price,
    note: input.note || null,
    active: input.active,
  };
}

materials.post("/", zValidator("json", materialInput), async (c) => {
  const created = await prisma.material.create({
    data: toMaterialData(c.req.valid("json")),
  });
  return c.json(serialize(created), 201);
});

materials.put("/:id", zValidator("json", materialInput), async (c) => {
  const updated = await prisma.material.update({
    where: { id: c.req.param("id") },
    data: toMaterialData(c.req.valid("json")),
  });
  return c.json(serialize(updated));
});

materials.delete("/:id", requireRole("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const used = await prisma.stockMove.count({ where: { materialId: id } });
  if (used > 0) {
    return c.json(
      {
        error:
          "По расходнику уже есть движения — удалить нельзя, выключите его (сделайте неактивным) вместо удаления",
      },
      409,
    );
  }
  await prisma.material.delete({ where: { id } });
  return c.body(null, 204);
});
