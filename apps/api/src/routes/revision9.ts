import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import {
  requireAuth,
  requireManager,
  requireRole,
  requireStaff,
} from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";
import { lockDeal, notifyStaff, syncWorkshopTotal } from "../lib/revision9";

export const revision9 = new Hono();
revision9.use("*", requireAuth);
const conflict = (message: string) => new HTTPException(409, { message });

revision9.get("/notifications", async (c) =>
  c.json(
    serialize(
      await prisma.staffNotification.findMany({
        where: { userId: c.get("user").sub, readAt: null },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ),
  ),
);
revision9.patch("/notifications/:id/read", async (c) => {
  await prisma.staffNotification.updateMany({
    where: { id: c.req.param("id"), userId: c.get("user").sub },
    data: { readAt: new Date() },
  });
  return c.body(null, 204);
});

revision9.get("/shifts", requireStaff, async (c) => {
  const userId = c.req.query("userId");
  return c.json(
    serialize(
      await prisma.userShift.findMany({
        where: userId ? { userId } : {},
        include: { user: { select: { name: true } } },
        orderBy: { startsAt: "asc" },
        take: 1000,
      }),
    ),
  );
});
const shiftInput = z
  .object({
    userId: z.string().min(1),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    note: z.string().max(500).optional(),
  })
  .refine((x) => Date.parse(x.endsAt) > Date.parse(x.startsAt), {
    message: "Окончание смены должно быть позже начала",
  });
revision9.post(
  "/shifts",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", shiftInput),
  async (c) => {
    const i = c.req.valid("json");
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${i.userId} FOR UPDATE`;
      const employee = await tx.user.findUnique({ where: { id: i.userId } });
      if (!employee?.active) throw conflict("Выберите действующего сотрудника");
      if (
        await tx.userShift.findFirst({
          where: {
            userId: i.userId,
            startsAt: { lt: new Date(i.endsAt) },
            endsAt: { gt: new Date(i.startsAt) },
          },
        })
      )
        throw conflict("Смена пересекается с другой сменой сотрудника");
      return tx.userShift.create({ data: i });
    });
    return c.json(serialize(result), 201);
  },
);
revision9.delete("/shifts/:id", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  await prisma.userShift.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});

revision9.get("/clients/:id/vip", requireStaff, async (c) => {
  const id = c.req.param("id");
  const cl = await prisma.client.findUniqueOrThrow({ where: { id } });
  const payments = await prisma.payment.aggregate({
    where: {
      deal: { clientId: id, stage: { kind: { not: "LOST" } } },
      method: { not: "BONUS" },
    },
    _sum: { amount: true },
  });
  const paid = Number(payments._sum.amount ?? 0);
  return c.json({
    paid,
    vipOverride: cl.vipOverride,
    isVip: cl.vipOverride ?? paid >= 30000,
  });
});

revision9.patch(
  "/clients/:id/vip",
  requireManager,
  zValidator("json", z.object({ value: z.boolean().nullable() })),
  async (c) => {
    const cl = await prisma.client.findUniqueOrThrow({
      where: { id: c.req.param("id") },
    });
    if (cl.mergedIntoId)
      throw conflict("Клиент уже объединён. Откройте основную карточку");
    return c.json(
      serialize(
        await prisma.client.update({
          where: { id: cl.id },
          data: { vipOverride: c.req.valid("json").value },
        }),
      ),
    );
  },
);

revision9.get("/deals/:id/workshops", requireStaff, async (c) =>
  c.json(
    serialize(
      await prisma.workshopAllocation.findMany({
        where: { dealId: c.req.param("id") },
        orderBy: { receivedAt: "asc" },
      }),
    ),
  ),
);
revision9.post(
  "/deals/:id/transfer",
  requireManager,
  zValidator(
    "json",
    z.object({
      partnerId: z.string().min(1),
      amount: z.number().finite().min(0).max(9999999999),
      note: z.string().max(1000).optional(),
    }),
  ),
  async (c) => {
    const id = c.req.param("id"),
      i = c.req.valid("json");
    const result = await prisma.$transaction(async (tx) => {
      await lockDeal(tx, id);
      const d = await tx.deal.findUniqueOrThrow({
        where: { id },
        include: { stage: true, workshop: true, workshopAllocations: true },
      });
      if (d.stage.kind !== "OPEN")
        throw conflict("Нельзя передать закрытый заказ");
      const target = await tx.partner.findUnique({
        where: { id: i.partnerId },
      });
      if (!target?.active || target.kind !== "WORKSHOP")
        throw conflict("Выберите действующий цех");
      if (d.workshopId === target.id)
        throw conflict("Заказ уже находится в этом цехе");
      if (
        !d.workshopAllocations.length &&
        (d.workshopId ||
          d.ownWorkshop ||
          Number(d.contractorSum) > 0 ||
          d.contractorName)
      ) {
        await tx.workshopAllocation.create({
          data: {
            dealId: id,
            partnerId: d.workshopId,
            workshopName:
              d.workshop?.name ??
              d.contractorName ??
              (d.ownWorkshop
                ? "Свой цех (не выбран в справочнике)"
                : "Цех не указан"),
            amount: d.contractorSum ?? 0,
            receivedAt: d.createdAt,
            finishedAt: new Date(),
            note: "Затраты до первой передачи. Точная дата поступления в цех не была записана.",
          },
        });
      }
      await tx.workshopAllocation.updateMany({
        where: { dealId: id, finishedAt: null },
        data: { finishedAt: new Date() },
      });
      const allocation = await tx.workshopAllocation.create({
        data: {
          dealId: id,
          partnerId: target.id,
          workshopName: target.name,
          amount: i.amount,
          note: i.note,
        },
      });
      await tx.deal.update({
        where: { id },
        data: {
          workshopId: target.id,
          ownWorkshop: target.isOwn,
          contractorName: target.name,
        },
      });
      await syncWorkshopTotal(tx, id);
      await notifyStaff(tx, {
        key: `arrival:${allocation.id}`,
        kind: "WORKSHOP_ARRIVAL",
        title: `Заказ №${d.number} передан в цех`,
        text: target.name,
        dealId: id,
        roles: ["TECHNOLOGIST", "ADMIN", "DIRECTOR", "MANAGER"],
      });
      return allocation;
    });
    return c.json(serialize(result), 201);
  },
);
revision9.patch(
  "/workshops/:id/cost",
  requireManager,
  zValidator(
    "json",
    z.object({ amount: z.number().finite().min(0).max(9999999999) }),
  ),
  async (c) => {
    const row = await prisma.workshopAllocation.findUniqueOrThrow({
      where: { id: c.req.param("id") },
    });
    await prisma.$transaction(async (tx) => {
      await lockDeal(tx, row.dealId);
      await tx.workshopAllocation.update({
        where: { id: row.id },
        data: c.req.valid("json"),
      });
      await syncWorkshopTotal(tx, row.dealId);
    });
    return c.body(null, 204);
  },
);
