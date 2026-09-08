/**
 * Продвижение (пункт «Продвиж.» на эскизе заказчика): маркетинговая отдача
 * источников, заказы «взять отзыв» и спящие клиенты для реактивации
 * (кросс-маркетинг/рассылки).
 */
import { Hono } from "hono";
import { requireAuth, requireManager } from "../auth";
import { prisma } from "../db";
import { parsePeriodDate } from "../lib/dates";

export const promotion = new Hono();

promotion.use("*", requireAuth, requireManager);

/** Период из query: from/to (голые даты — в бизнес-таймзоне). */
function period(c: { req: { query: (k: string) => string | undefined } }) {
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  return {
    ...(from ? { gte: from } : {}),
    ...(to ? { lte: to } : {}),
  };
}

/**
 * Отдача источников: лиды (созданные за период), успехи и выручка, а к ним —
 * деньги, которые в канал вложили (доработка 6, п. 10). Расход берём из
 * «Учёта расходов» по привязке траты к источнику; из него считаем стоимость
 * лида (расход / заявки) и стоимость клиента (расход / успешные заказы).
 * Отдаём ещё и строку «Итого» — владелец смотрит сначала на неё.
 */
promotion.get("/sources", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  // Расходы хранятся помесячно — период сравниваем по «ГГГГ-ММ»
  const fromYM = c.req.query("from")?.slice(0, 7);
  const toYM = c.req.query("to")?.slice(0, 7);

  const [created, won, sources, spend] = await Promise.all([
    prisma.deal.groupBy({
      by: ["sourceId"],
      where: { ...(hasPeriod ? { createdAt: p } : {}) },
      _count: { _all: true },
    }),
    prisma.deal.groupBy({
      by: ["sourceId"],
      where: {
        stage: { kind: "WON" },
        ...(hasPeriod ? { closedAt: p } : {}),
      },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.leadSource.findMany(),
    prisma.expense.groupBy({
      by: ["sourceId"],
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
    }),
  ]);

  const byId = new Map(sources.map((s) => [s.id, s]));
  const wonById = new Map(won.map((w) => [w.sourceId, w]));
  const spendById = new Map(
    spend.map((e) => [e.sourceId, e._sum.amount?.toNumber() ?? 0]),
  );
  const ids = new Set([
    ...created.map((r) => r.sourceId),
    ...won.map((r) => r.sourceId),
    // Канал без заявок, но с расходом — как раз тот случай, который надо видеть
    ...spend.filter((e) => e.sourceId).map((e) => e.sourceId),
  ]);

  const rows = [...ids].map((sourceId) => {
    const total =
      created.find((r) => r.sourceId === sourceId)?._count._all ?? 0;
    const w = wonById.get(sourceId);
    const wonCount = w?._count._all ?? 0;
    const revenue = w?._sum.amount?.toNumber() ?? 0;
    const cost = spendById.get(sourceId) ?? 0;
    return {
      sourceId,
      name: sourceId ? (byId.get(sourceId)?.name ?? "—") : "Без источника",
      color: sourceId ? (byId.get(sourceId)?.color ?? null) : null,
      leads: total,
      won: wonCount,
      conversion: total ? Math.round((wonCount / total) * 100) : 0,
      revenue,
      avgCheck: wonCount ? Math.round(revenue / wonCount) : 0,
      // Деньги канала: расход, стоимость лида и стоимость клиента
      cost,
      cpl: cost > 0 && total > 0 ? Math.round(cost / total) : null,
      cac: cost > 0 && wonCount > 0 ? Math.round(cost / wonCount) : null,
      // Сколько выручки принёс рубль рекламы
      romi: cost > 0 ? Math.round((revenue / cost) * 100) / 100 : null,
    };
  });
  rows.sort((a, b) => b.revenue - a.revenue || b.leads - a.leads);

  const sum = (f: (r: (typeof rows)[number]) => number) =>
    rows.reduce((acc, r) => acc + f(r), 0);
  const leads = sum((r) => r.leads);
  const wonTotal = sum((r) => r.won);
  const revenue = Math.round(sum((r) => r.revenue) * 100) / 100;
  // В итог берём все расходы периода, включая не привязанные к каналу
  const costAll =
    Math.round(
      spend.reduce((acc, e) => acc + (e._sum.amount?.toNumber() ?? 0), 0) * 100,
    ) / 100;

  return c.json({
    rows,
    totals: {
      leads,
      won: wonTotal,
      conversion: leads ? Math.round((wonTotal / leads) * 100) : 0,
      revenue,
      avgCheck: wonTotal ? Math.round(revenue / wonTotal) : 0,
      cost: costAll,
      cpl: costAll > 0 && leads > 0 ? Math.round(costAll / leads) : null,
      cac: costAll > 0 && wonTotal > 0 ? Math.round(costAll / wonTotal) : null,
      romi: costAll > 0 ? Math.round((revenue / costAll) * 100) / 100 : null,
    },
  });
});

// Выданные заказы с пометкой «взять отзыв» — рабочий список для обзвона
promotion.get("/reviews", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const rows = await prisma.deal.findMany({
    where: {
      askReview: true,
      stage: { kind: "WON" },
      ...(hasPeriod ? { closedAt: p } : {}),
    },
    orderBy: { closedAt: "desc" },
    take: 100,
    select: {
      id: true,
      number: true,
      title: true,
      itemName: true,
      amount: true,
      closedAt: true,
      client: { select: { id: true, name: true, phone: true } },
      source: { select: { name: true, color: true } },
    },
  });
  return c.json(rows.map((r) => ({ ...r, amount: r.amount.toNumber() })));
});

// Спящие клиенты: последний заказ старше N дней (по умолчанию 60) —
// база для реактивации. Сортировка по потраченному (ценные — первыми).
promotion.get("/dormant", async (c) => {
  const days = Math.min(
    Math.max(Number.parseInt(c.req.query("days") ?? "60", 10) || 60, 7),
    720,
  );
  const cutoff = new Date(Date.now() - days * 86400000);

  const [lastByClient, wonByClient] = await Promise.all([
    prisma.deal.groupBy({
      by: ["clientId"],
      _max: { createdAt: true },
      _count: { _all: true },
    }),
    prisma.deal.groupBy({
      by: ["clientId"],
      where: { stage: { kind: "WON" } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ]);

  const dormantIds = lastByClient
    .filter((r) => r._max.createdAt && r._max.createdAt < cutoff)
    .map((r) => r.clientId);
  const clients = await prisma.client.findMany({
    where: { id: { in: dormantIds } },
    select: { id: true, name: true, phone: true },
  });

  const lastById = new Map(lastByClient.map((r) => [r.clientId, r]));
  const wonById = new Map(wonByClient.map((r) => [r.clientId, r]));
  const rows = clients
    .map((cl) => ({
      clientId: cl.id,
      name: cl.name,
      phone: cl.phone,
      lastDealAt: lastById.get(cl.id)?._max.createdAt ?? null,
      dealsCount: lastById.get(cl.id)?._count._all ?? 0,
      totalSpent: wonById.get(cl.id)?._sum.amount?.toNumber() ?? 0,
    }))
    .sort(
      (a, b) =>
        b.totalSpent - a.totalSpent ||
        (a.lastDealAt && b.lastDealAt
          ? b.lastDealAt.getTime() - a.lastDealAt.getTime()
          : 0),
    )
    .slice(0, 100);
  return c.json({ days, rows });
});
