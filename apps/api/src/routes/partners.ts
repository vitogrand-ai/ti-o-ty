import { parsePeriodDate } from "../lib/dates";
/**
 * Партнёры: коллаборации по обмену клиентами и цеха-подрядчики.
 * Свой цех — запись с kind = WORKSHOP и isOwn = true; такую можно
 * отредактировать, но не удалить, пока на неё ссылаются заказы.
 */
import { normalizePhone, partnerInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireManager, requireStaff } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const partners = new Hono();

partners.use("*", requireAuth, requireStaff);

/** Список партнёров: сколько клиентов привели и сколько заказов сделали. */
partners.get("/", async (c) => {
  const kind = c.req.query("kind");
  const fromRaw = c.req.query("from"),
    toRaw = c.req.query("to");
  const from = fromRaw ? parsePeriodDate(fromRaw) : null;
  const to = toRaw ? parsePeriodDate(toRaw + "T23:59:59.999") : null;
  if ((fromRaw && !from) || (toRaw && !to) || (from && to && from > to))
    return c.json({ error: "Проверьте период" }, 400);
  const range = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
  const data = await prisma.partner.findMany({
    where: kind === "COLLAB" || kind === "WORKSHOP" ? { kind } : undefined,
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: {
      _count: { select: { referrals: true, deals: true, allocations: true } },
    },
  });

  // Сколько денег принесли приведённые клиенты — ценность коллаборации
  const revenue = await prisma.deal.groupBy({
    by: ["clientId"],
    where: { closedAt: { not: null, ...range }, stage: { kind: "WON" } },
    _sum: { amount: true },
  });
  const byClient = new Map(
    revenue.map((r) => [r.clientId, Number(r._sum.amount ?? 0)]),
  );
  const referredClients = await prisma.client.findMany({
    where: { referrerId: { not: null } },
    select: { id: true, referrerId: true },
  });
  const byPartner = new Map<string, number>();
  for (const cl of referredClients) {
    if (!cl.referrerId) continue;
    byPartner.set(
      cl.referrerId,
      (byPartner.get(cl.referrerId) ?? 0) + (byClient.get(cl.id) ?? 0),
    );
  }

  const allocations = await prisma.workshopAllocation.findMany({
    where: { receivedAt: range },
    include: {
      deal: { select: { amount: true, stage: { select: { kind: true } } } },
    },
  });
  const legacy = await prisma.deal.findMany({
    where: {
      workshopId: { not: null },
      workshopAllocations: { none: {} },
      ...(from || to ? { createdAt: range } : {}),
    },
    select: {
      id: true,
      workshopId: true,
      amount: true,
      contractorSum: true,
      stage: { select: { kind: true } },
    },
  });
  const workshopStats = new Map<
    string,
    { revenue: number; cost: number; ids: Set<string> }
  >();
  const add = (
    partnerId: string,
    dealId: string,
    amount: number,
    cost: number,
    lost: boolean,
  ) => {
    const x = workshopStats.get(partnerId) ?? {
      revenue: 0,
      cost: 0,
      ids: new Set<string>(),
    };
    if (!x.ids.has(dealId)) x.revenue += lost ? 0 : amount;
    x.ids.add(dealId);
    x.cost += cost;
    workshopStats.set(partnerId, x);
  };
  for (const a of allocations)
    if (a.partnerId)
      add(
        a.partnerId,
        a.dealId,
        Number(a.deal.amount),
        Number(a.amount),
        a.deal.stage.kind === "LOST",
      );
  for (const d of legacy)
    if (d.workshopId)
      add(
        d.workshopId,
        d.id,
        Number(d.amount),
        Number(d.contractorSum ?? 0),
        d.stage.kind === "LOST",
      );
  return c.json(
    serialize(
      data.map((p) => ({
        ...p,
        referralRevenue:
          p.kind === "WORKSHOP"
            ? (workshopStats.get(p.id)?.revenue ?? 0)
            : (byPartner.get(p.id) ?? 0),
        workshopCost: workshopStats.get(p.id)?.cost ?? 0,
        periodOrders:
          p.kind === "WORKSHOP"
            ? (workshopStats.get(p.id)?.ids.size ?? 0)
            : undefined,
      })),
    ),
  );
});

partners.post(
  "/",
  requireManager,
  zValidator("json", partnerInput),
  async (c) => {
    const i = c.req.valid("json");
    const created = await prisma.partner.create({
      data: {
        name: i.name,
        kind: i.kind,
        isOwn: i.isOwn,
        contact: i.contact || null,
        phone: i.phone || null,
        phoneNorm: normalizePhone(i.phone),
        email: i.email || null,
        address: i.address || null,
        promoCode: i.promoCode ? i.promoCode.trim().toUpperCase() : null,
        notes: i.notes || null,
        active: i.active,
      },
    });
    return c.json(serialize(created), 201);
  },
);

partners.put(
  "/:id",
  requireManager,
  zValidator("json", partnerInput),
  async (c) => {
    const i = c.req.valid("json");
    const updated = await prisma.partner.update({
      where: { id: c.req.param("id") },
      data: {
        name: i.name,
        kind: i.kind,
        isOwn: i.isOwn,
        contact: i.contact || null,
        phone: i.phone || null,
        phoneNorm: normalizePhone(i.phone),
        email: i.email || null,
        address: i.address || null,
        promoCode: i.promoCode ? i.promoCode.trim().toUpperCase() : null,
        notes: i.notes || null,
        active: i.active,
      },
    });
    return c.json(serialize(updated));
  },
);

partners.delete("/:id", requireManager, async (c) => {
  const id = c.req.param("id");
  const used = await prisma.partner.findUnique({
    where: { id },
    include: {
      _count: { select: { referrals: true, deals: true, allocations: true } },
    },
  });
  if (!used) return c.body(null, 204);
  if (
    used._count.referrals > 0 ||
    used._count.deals > 0 ||
    used._count.allocations > 0
  ) {
    return c.json(
      {
        error:
          "Партнёр используется в клиентах или заказах — снимите отметку «активен» вместо удаления",
      },
      409,
    );
  }
  await prisma.partner.delete({ where: { id } });
  return c.body(null, 204);
});
