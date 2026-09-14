/**
 * Финансы: поступления по методам оплаты, расходы (цех и все статьи),
 * прибыль и дебиторка (заказы с неоплаченным остатком).
 * Доступ — только ADMIN и DIRECTOR (см. ROLE_ACCESS.finance «только админ»
 * на эскизе заказчика).
 */
import { Hono } from "hono";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import { parsePeriodDate } from "../lib/dates";
import { expensesTotal } from "../lib/expenses";

export const finance = new Hono();

finance.use("*", requireAuth, requireRole("ADMIN", "DIRECTOR"));

/** Период из query: from/to (голые даты — в бизнес-таймзоне). */
function period(c: { req: { query: (k: string) => string | undefined } }) {
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  return {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  };
}

// Сводка: оплаты (всего и по методам), выручка/цех/прибыль, дебиторка
finance.get("/summary", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;

  const [paymentsAgg, byMethod, wonAgg, openDeals] = await Promise.all([
    prisma.payment.aggregate({
      where: { ...(hasPeriod ? { paidAt: p } : {}) },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.payment.groupBy({
      by: ["method"],
      where: { ...(hasPeriod ? { paidAt: p } : {}) },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    // Выручка — заказы, принятые в работу за период (доработка 6, п. 3):
    // деньги считаем с приёмки изделия, а не с закрытия сделки.
    prisma.deal.aggregate({
      where: {
        stage: { kind: { not: "LOST" } },
        acceptedAt: hasPeriod ? p : { not: null },
      },
      _sum: { amount: true, contractorSum: true },
      _count: { _all: true },
    }),
    // Дебиторка — текущее состояние (без фильтра периода): все непроигранные
    // сделки с суммой; остаток считаем по оплатам в JS.
    prisma.deal.findMany({
      where: { stage: { kind: { not: "LOST" } }, amount: { gt: 0 } },
      select: {
        id: true,
        number: true,
        title: true,
        amount: true,
        readyAt: true,
        client: { select: { id: true, name: true, phone: true } },
        stage: { select: { name: true, kind: true, color: true } },
        payments: { select: { amount: true } },
      },
    }),
  ]);

  const debtors = openDeals
    .map((d) => {
      const amount = d.amount.toNumber();
      const paid = d.payments.reduce(
        (acc, pm) => acc + pm.amount.toNumber(),
        0,
      );
      return {
        dealId: d.id,
        number: d.number,
        title: d.title,
        client: d.client,
        stage: d.stage,
        readyAt: d.readyAt,
        amount,
        paid,
        remaining: Math.round((amount - paid) * 100) / 100,
      };
    })
    .filter((d) => d.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining);

  const wonAmount = wonAgg._sum.amount?.toNumber() ?? 0;
  const contractorSum = wonAgg._sum.contractorSum?.toNumber() ?? 0;
  // Прибыль считаем по всем статьям расходов, а не только по цеху
  const expensesSum = await expensesTotal(prisma, p);

  return c.json({
    paymentsSum: paymentsAgg._sum.amount?.toNumber() ?? 0,
    paymentsCount: paymentsAgg._count._all,
    byMethod: byMethod
      .map((m) => ({
        method: m.method,
        sum: m._sum.amount?.toNumber() ?? 0,
        count: m._count._all,
      }))
      .sort((a, b) => b.sum - a.sum),
    wonAmount,
    wonCount: wonAgg._count._all,
    contractorSum,
    expensesSum,
    profit: Math.round((wonAmount - contractorSum - expensesSum) * 100) / 100,
    receivableSum:
      Math.round(debtors.reduce((acc, d) => acc + d.remaining, 0) * 100) / 100,
    receivableCount: debtors.length,
    debtors: debtors.slice(0, 50),
  });
});

// Журнал оплат за период (последние 100)
finance.get("/payments", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const rows = await prisma.payment.findMany({
    where: { ...(hasPeriod ? { paidAt: p } : {}) },
    orderBy: { paidAt: "desc" },
    take: 100,
    include: {
      deal: {
        select: {
          id: true,
          number: true,
          title: true,
          client: { select: { name: true } },
        },
      },
    },
  });
  return c.json(
    rows.map((r) => ({
      id: r.id,
      paidAt: r.paidAt,
      amount: r.amount.toNumber(),
      method: r.method,
      note: r.note,
      deal: {
        id: r.deal.id,
        number: r.deal.number,
        title: r.deal.title,
        clientName: r.deal.client?.name ?? "—",
      },
    })),
  );
});
