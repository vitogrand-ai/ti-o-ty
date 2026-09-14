/**
 * Настраиваемые воронки продаж и их этапы.
 * Инварианты:
 *  - в системе всегда есть хотя бы одна воронка и ровно одна isDefault;
 *  - в каждой воронке ровно один этап WON и один LOST (создаются автоматически,
 *    их нельзя удалить); рабочие (OPEN) этапы настраиваются свободно;
 *  - нельзя удалить этап/воронку, на которых есть сделки.
 */
import { pipelineInput, stageInput, stageReorderInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const pipelines = new Hono();

// Читать воронки нужно всем, кто видит сделки; менять — руководству.
pipelines.use("*", requireAuth);

const stagesInclude = {
  stages: { orderBy: { position: "asc" as const } },
};

/** Порядок этапов для UI: рабочие по position, затем WON, затем LOST. */
function sortStages<T extends { kind: string; position: number }>(
  stages: T[],
): T[] {
  const rank = (k: string) => (k === "OPEN" ? 0 : k === "WON" ? 1 : 2);
  return [...stages].sort(
    (a, b) => rank(a.kind) - rank(b.kind) || a.position - b.position,
  );
}

pipelines.get("/", async (c) => {
  const data = await prisma.pipeline.findMany({
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      ...stagesInclude,
      _count: { select: { deals: true } },
    },
  });
  return c.json(
    serialize(data.map((p) => ({ ...p, stages: sortStages(p.stages) }))),
  );
});

// Создание воронки: рабочие этапы по умолчанию + финальные WON/LOST.
pipelines.post(
  "/",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", pipelineInput),
  async (c) => {
    const { name } = c.req.valid("json");
    const count = await prisma.pipeline.count();
    const created = await prisma.pipeline.create({
      data: {
        name,
        position: count,
        isDefault: count === 0, // первая воронка — по умолчанию
        stages: {
          create: [
            { name: "Новая", kind: "OPEN", position: 0, color: "#7C5CFC" },
            { name: "В работе", kind: "OPEN", position: 1, color: "#2E90FA" },
            { name: "Выиграна", kind: "WON", position: 100, color: "#12B76A" },
            {
              name: "Проиграна",
              kind: "LOST",
              position: 101,
              color: "#F04438",
            },
          ],
        },
      },
      include: stagesInclude,
    });
    return c.json(
      serialize({ ...created, stages: sortStages(created.stages) }),
      201,
    );
  },
);

pipelines.put(
  "/:id",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", pipelineInput),
  async (c) => {
    const updated = await prisma.pipeline.update({
      where: { id: c.req.param("id") },
      data: { name: c.req.valid("json").name },
      include: stagesInclude,
    });
    return c.json(
      serialize({ ...updated, stages: sortStages(updated.stages) }),
    );
  },
);

// Назначить воронку по умолчанию (для новых сделок)
pipelines.post("/:id/default", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  const id = c.req.param("id");
  await prisma.$transaction([
    prisma.pipeline.updateMany({ data: { isDefault: false } }),
    prisma.pipeline.update({ where: { id }, data: { isDefault: true } }),
  ]);
  return c.json({ ok: true });
});

pipelines.delete("/:id", requireRole("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const total = await prisma.pipeline.count();
  if (total <= 1) {
    return c.json({ error: "Нельзя удалить последнюю воронку" }, 409);
  }
  const deals = await prisma.deal.count({ where: { pipelineId: id } });
  if (deals > 0) {
    return c.json({ error: "В воронке есть сделки — удаление запрещено" }, 409);
  }
  const wasDefault = await prisma.pipeline.findUnique({
    where: { id },
    select: { isDefault: true },
  });
  await prisma.pipeline.delete({ where: { id } });
  // Инвариант «ровно одна воронка по умолчанию»
  if (wasDefault?.isDefault) {
    const first = await prisma.pipeline.findFirst({
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    if (first) {
      await prisma.pipeline.update({
        where: { id: first.id },
        data: { isDefault: true },
      });
    }
  }
  return c.body(null, 204);
});

// ─────────────────── Этапы ───────────────────

/**
 * «Выручка считается с этого этапа» — признак ровно одного этапа воронки:
 * иначе один и тот же заказ попал бы в выручку дважды.
 */
async function keepSingleRevenueStart(pipelineId: string, keepId: string) {
  await prisma.stage.updateMany({
    where: { pipelineId, revenueStart: true, id: { not: keepId } },
    data: { revenueStart: false },
  });
}

// Добавить рабочий этап
pipelines.post(
  "/:id/stages",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", stageInput),
  async (c) => {
    const pipelineId = c.req.param("id");
    const input = c.req.valid("json");
    const maxPos = await prisma.stage.aggregate({
      where: { pipelineId, kind: "OPEN" },
      _max: { position: true },
    });
    const created = await prisma.stage.create({
      data: {
        pipelineId,
        name: input.name,
        color: input.color || null,
        kind: "OPEN",
        position: (maxPos._max.position ?? -1) + 1,
        revenueStart: input.revenueStart ?? false,
        isWorkshop: input.isWorkshop ?? false,
        isJunk: input.isJunk ?? false,
      },
    });
    // Признак «выручка отсюда» в воронке один — снимаем его с прочих этапов
    if (input.revenueStart)
      await keepSingleRevenueStart(pipelineId, created.id);
    return c.json(serialize(created), 201);
  },
);

// Переименовать/перекрасить этап (в т.ч. финальный)
pipelines.put(
  "/stages/:stageId",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", stageInput),
  async (c) => {
    const input = c.req.valid("json");
    const updated = await prisma.stage.update({
      where: { id: c.req.param("stageId") },
      data: {
        name: input.name,
        color: input.color || null,
        ...(input.revenueStart !== undefined
          ? { revenueStart: input.revenueStart }
          : {}),
        ...(input.isWorkshop !== undefined
          ? { isWorkshop: input.isWorkshop }
          : {}),
        ...(input.isJunk !== undefined ? { isJunk: input.isJunk } : {}),
      },
    });
    if (input.revenueStart) {
      await keepSingleRevenueStart(updated.pipelineId, updated.id);
    }
    return c.json(serialize(updated));
  },
);

// Изменить порядок рабочих этапов: ids — в новом порядке
pipelines.post(
  "/:id/stages/reorder",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", stageReorderInput),
  async (c) => {
    const pipelineId = c.req.param("id");
    const { ids } = c.req.valid("json");
    const stages = await prisma.stage.findMany({
      where: { pipelineId, kind: "OPEN" },
      select: { id: true },
    });
    const known = new Set(stages.map((s) => s.id));
    const ordered = ids.filter((id) => known.has(id));
    await prisma.$transaction(
      ordered.map((id, idx) =>
        prisma.stage.update({ where: { id }, data: { position: idx } }),
      ),
    );
    return c.json({ ok: true });
  },
);

pipelines.delete(
  "/stages/:stageId",
  requireRole("ADMIN", "DIRECTOR"),
  async (c) => {
    const id = c.req.param("stageId");
    const stage = await prisma.stage.findUnique({ where: { id } });
    if (!stage) return c.body(null, 204);
    if (stage.kind !== "OPEN") {
      return c.json({ error: "Финальные этапы удалить нельзя" }, 409);
    }
    const open = await prisma.stage.count({
      where: { pipelineId: stage.pipelineId, kind: "OPEN" },
    });
    if (open <= 1) {
      return c.json({ error: "Нельзя удалить последний рабочий этап" }, 409);
    }
    const deals = await prisma.deal.count({ where: { stageId: id } });
    if (deals > 0) {
      return c.json(
        { error: "На этапе есть сделки — удаление запрещено" },
        409,
      );
    }
    await prisma.stage.delete({ where: { id } });
    return c.body(null, 204);
  },
);
