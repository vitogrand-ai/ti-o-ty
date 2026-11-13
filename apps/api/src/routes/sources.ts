import { leadSourceInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireManager } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";
import { ACQUISITION_SOURCES } from "../lib/revision8";

export const sources = new Hono();

sources.use("*", requireAuth, requireManager);

// Источники привлечения с количеством клиентов и сделок
sources.get("/", async (c) => {
  const data = await prisma.leadSource.findMany({
    where: { name: { in: [...ACQUISITION_SOURCES] } },
    orderBy: { name: "asc" },
    include: { _count: { select: { clients: true, deals: true } } },
  });
  return c.json(serialize(data));
});

sources.post("/", zValidator("json", leadSourceInput), async (c) => {
  const input = c.req.valid("json");
  const created = await prisma.leadSource.create({
    data: { name: input.name, color: input.color || null },
  });
  return c.json(serialize(created), 201);
});

sources.put("/:id", zValidator("json", leadSourceInput), async (c) => {
  const input = c.req.valid("json");
  const updated = await prisma.leadSource.update({
    where: { id: c.req.param("id") },
    data: { name: input.name, color: input.color || null },
  });
  return c.json(serialize(updated));
});

sources.delete("/:id", async (c) => {
  const id = c.req.param("id");
  // Источник проставлен у клиентов/сделок как nullable-ссылка: при удалении
  // выставим её в null вручную, чтобы не упасть на ограничении внешнего ключа.
  await prisma.$transaction([
    prisma.client.updateMany({
      where: { sourceId: id },
      data: { sourceId: null },
    }),
    prisma.deal.updateMany({
      where: { sourceId: id },
      data: { sourceId: null },
    }),
    prisma.conversation.updateMany({
      where: { sourceId: id },
      data: { sourceId: null },
    }),
    prisma.leadSource.delete({ where: { id } }),
  ]);
  return c.body(null, 204);
});
