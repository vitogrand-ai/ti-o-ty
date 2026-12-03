import { readCareSettings } from "../lib/customerCare";
/**
 * Аналитика по сделкам. Все агрегаты по суммам считаются в БД (Decimal _sum),
 * группировка по месяцам — в бизнес-таймзоне (BUSINESS_UTC_OFFSET), чтобы
 * выручка не «утекала» между месяцами на границах.
 */
import {
  COMPLAINT_OPEN_STATUSES,
  complaintRate,
  npsScore as npsValue,
  round2,
} from "@crmbase/shared";
import { Hono } from "hono";
import { requireAuth, requireManager } from "../auth";
import { prisma } from "../db";
import { BUSINESS_UTC_OFFSET, parsePeriodDate } from "../lib/dates";
import { leadsTotal } from "../lib/dealMetrics";
import { expensesTotal } from "../lib/expenses";
import { isFeatureOn } from "../lib/features";
import {
  TARGET_FIRST_RESPONSE_MIN,
  dialogOwner,
  scoreDialog,
  summarizeByManager,
  workingMinutesBetween,
} from "../lib/dialogQuality";
import { marketingTotals } from "../lib/marketing";

export const analytics = new Hono();

analytics.use("*", requireAuth, requireManager);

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
 * Метрика «Жалобы» (доработка 7, п. 8).
 *
 * Доля считается от числа заказов того же периода — это ответ на вопрос
 * «часто ли мы ошибаемся», а не «сколько жалоб пришло». Средний срок решения
 * берём только по закрытым претензиям: открытая ещё не имеет срока, и её
 * возраст занижал бы показатель.
 */
async function complaintsSummary(
  p: Record<string, Date>,
  dealsInPeriod: number,
) {
  const hasPeriod = Object.keys(p).length > 0;
  const where = hasPeriod ? { createdAt: p } : {};

  const [total, open, rows, compensation] = await Promise.all([
    prisma.complaint.count({ where }),
    prisma.complaint.count({
      where: { ...where, status: { in: COMPLAINT_OPEN_STATUSES } },
    }),
    prisma.complaint.findMany({
      where: { ...where, resolvedAt: { not: null } },
      select: { createdAt: true, resolvedAt: true },
    }),
    prisma.complaint.aggregate({ where, _sum: { compensation: true } }),
  ]);

  const hours = rows
    .map((r) =>
      r.resolvedAt
        ? (r.resolvedAt.getTime() - r.createdAt.getTime()) / 3_600_000
        : 0,
    )
    .filter((h) => h > 0);

  return {
    total,
    open,
    resolved: rows.length,
    rate: complaintRate(total, dealsInPeriod),
    avgResolveHours: hours.length
      ? Math.round(hours.reduce((a, b) => a + b, 0) / hours.length)
      : null,
    compensation: compensation._sum.compensation?.toNumber() ?? 0,
  };
}

/**
 * Выручка (доработка 6, п. 3) — заказы, дошедшие до этапа приёмки изделия,
 * по дате приёмки, а не по дате закрытия сделки. Отказы не в счёт: вещь,
 * которую вернули клиенту, деньгами не стала.
 */
function revenueWhere(p: Record<string, Date>, hasPeriod: boolean) {
  return {
    stage: { kind: { not: "LOST" as const } },
    acceptedAt: hasPeriod ? p : { not: null },
  };
}

/** Ключ месяца "ГГГГ-ММ" или дня "ГГГГ-ММ-ДД" в бизнес-таймзоне. */
function dateKey(d: Date, granularity: "month" | "day"): string {
  const m = /^([+-])(\d\d):?(\d\d)$/.exec(BUSINESS_UTC_OFFSET);
  const offsetMin = m
    ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
    : 180;
  return new Date(d.getTime() + offsetMin * 60000)
    .toISOString()
    .slice(0, granularity === "day" ? 10 : 7);
}

// Сводка для дашборда
analytics.get("/summary", async (c) => {
  const createdAt = period(c);
  const closedAt = period(c);
  const hasPeriod = Object.keys(createdAt).length > 0;
  const acceptedOrders = revenueWhere(closedAt, hasPeriod);

  const [
    byKind,
    wonAgg,
    courierAgg,
    paymentsAgg,
    newClients,
    overdueTasks,
    tasksOpen,
    askReviewCount,
    lostAgg,
    clientsTotal,
    collabsActive,
    npsRows,
    loyaltyAgg,
    responseMsgs,
  ] = await Promise.all([
    // Сделки за период (по созданию): тип этапа, признак нецелевого этапа и
    // сумма — из них считаются и разрез воронки, и «сумма заявок»
    prisma.deal.findMany({
      where: { ...(hasPeriod ? { createdAt } : {}) },
      select: {
        amount: true,
        stage: { select: { kind: true, isJunk: true } },
      },
    }),
    // Выручка периода: заказы, принятые в работу (см. revenueWhere)
    prisma.deal.aggregate({
      where: acceptedOrders,
      _sum: { amount: true, contractorSum: true },
      _count: { _all: true },
    }),
    prisma.deal.aggregate({
      where: {
        ...acceptedOrders,
        deliveryType: { in: ["Курьер", "Яндекс"] },
      },
      _sum: { pickupCost: true, deliveryCost: true },
    }),
    prisma.payment.aggregate({
      where: { ...(hasPeriod ? { paidAt: period(c) } : {}) },
      _sum: { amount: true },
    }),
    prisma.client.count({
      where: { ...(hasPeriod ? { createdAt } : {}) },
    }),
    prisma.task.count({
      where: { done: false, dueDate: { lt: new Date() } },
    }),
    prisma.task.count({ where: { done: false } }),
    // Выданные заказы с пометкой «взять отзыв»
    prisma.deal.count({
      where: {
        askReview: true,
        stage: { kind: "WON" },
        ...(hasPeriod ? { closedAt } : { closedAt: { not: null } }),
      },
    }),
    // Упущенная выручка — сумма проигранных сделок за период
    prisma.deal.aggregate({
      where: {
        stage: { kind: "LOST" },
        ...(hasPeriod ? { closedAt } : { closedAt: { not: null } }),
      },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    // Клиентская база целиком (не только новые за период)
    prisma.client.count(),
    // Действующие коллаборации по кросс-маркетингу
    prisma.partner.count({ where: { kind: "COLLAB", active: true } }),
    // Оценки NPS для расчёта индекса
    prisma.client.findMany({
      where: { npsScore: { not: null } },
      select: { npsScore: true },
    }),
    // Программа лояльности: участники и суммарный баланс
    prisma.loyaltyAccount.aggregate({
      _sum: { balance: true },
      _count: { _all: true },
    }),
    // Сообщения последних диалогов — из них считаем время первого ответа
    prisma.message.findMany({
      where: { ...(hasPeriod ? { createdAt } : {}) },
      select: { conversationId: true, direction: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: 5000,
    }),
  ]);

  // Среднее время первого ответа: в каждом диалоге берём первое входящее и
  // первый исходящий ответ после него. Диалоги без ответа в расчёт не идут.
  const firstIn = new Map<string, Date>();
  const replyMin: number[] = [];
  for (const m of responseMsgs) {
    if (m.direction === "IN") {
      if (!firstIn.has(m.conversationId))
        firstIn.set(m.conversationId, m.createdAt);
    } else {
      const started = firstIn.get(m.conversationId);
      if (started) {
        // Считаем только рабочие часы приёма (10:00–20:00 МСК): заявка,
        // пришедшая ночью, не должна портить показатель — ответить раньше
        // открытия физически некому (доработка 6, п. 11).
        replyMin.push(workingMinutesBetween(started, m.createdAt));
        firstIn.delete(m.conversationId); // считаем только первый ответ
      }
    }
  }
  const avgResponseMin = replyMin.length
    ? Math.round(replyMin.reduce((a, b) => a + b, 0) / replyMin.length)
    : null;

  const counts = { OPEN: 0, WON: 0, LOST: 0 } as Record<string, number>;
  let dealsAmount = 0;
  for (const d of byKind) {
    counts[d.stage.kind] = (counts[d.stage.kind] ?? 0) + 1;
    dealsAmount += d.amount.toNumber();
  }

  // Доработка 9: заявка начинается с оценки; исторические даты не выдумываем.
  const cfg = await readCareSettings();
  const assessment = await prisma.stage.findMany({
    where: cfg.assessmentStageId
      ? { id: cfg.assessmentStageId }
      : { name: { equals: "Оценка работ", mode: "insensitive" } },
    select: { pipelineId: true, position: true },
  });
  const requestRows = await prisma.deal.findMany({
    where: {
      stage: { isJunk: false },
      OR: [
        { assessmentAt: hasPeriod ? createdAt : { not: null } },
        // Старый код не хранил дату оценки. Для старых карточек явно используем дату создания.
        ...(assessment.length
          ? [
              {
                assessmentAt: null,
                ...(hasPeriod ? { createdAt } : {}),
                OR: assessment.map((a) => ({
                  pipelineId: a.pipelineId,
                  stage: {
                    position: { gte: a.position },
                    kind: { not: "LOST" as const },
                  },
                })),
              },
            ]
          : []),
      ],
    },
    select: {
      amount: true,
      assessmentAt: true,
      stage: { select: { kind: true } },
    },
  });
  const leads = leadsTotal(
    requestRows.map((d) => ({ amount: Number(d.amount), isJunkStage: false })),
  );
  const requests = {
    OPEN: { count: 0, amount: 0 },
    WON: { count: 0, amount: 0 },
    LOST: { count: 0, amount: 0 },
    legacyCount: requestRows.filter((d) => !d.assessmentAt).length,
  };
  for (const d of requestRows) {
    requests[d.stage.kind].count++;
    requests[d.stage.kind].amount += Number(d.amount);
  }

  const closedCount = counts.WON + counts.LOST;
  const wonCount = wonAgg._count._all;
  const wonAmount = wonAgg._sum.amount?.toNumber() ?? 0;
  const wonContractorSum = wonAgg._sum.contractorSum?.toNumber() ?? 0;
  const courierCostsSum = round2(
    (courierAgg._sum.pickupCost?.toNumber() ?? 0) +
      (courierAgg._sum.deliveryCost?.toNumber() ?? 0),
  );

  // Жалобы (доработка 7, п. 8). Плитка появляется только при включённом
  // модуле: пока он выключен, отдаём null, и дашборд её не рисует — пустой
  // «0 жалоб» врал бы, что учёт ведётся.
  const complaints = (await isFeatureOn("complaints"))
    ? await complaintsSummary(createdAt, byKind.length)
    : null;

  // Все статьи расходов за месяцы периода — вычитаются из прибыли
  const expensesSum = await expensesTotal(prisma, createdAt);

  return c.json({
    complaints,
    dealsTotal: byKind.length,
    dealsOpen: counts.OPEN,
    dealsWon: counts.WON,
    dealsLost: counts.LOST,
    conversion: closedCount ? Math.round((counts.WON / closedCount) * 100) : 0,
    // Вся воронка периода, включая нецелевые — для разреза по этапам
    dealsAmount: Math.round(dealsAmount * 100) / 100,
    // Сумма заявок: все колонки канбана, кроме «Неквала»
    leadsAmount: leads.amount,
    leadsCount: leads.count,
    requests,
    assessmentConfigured: assessment.length > 0,
    wonAmount,
    profit: round2(
      wonAmount - wonContractorSum - expensesSum - courierCostsSum,
    ),
    marginalProfit: Math.round((wonAmount - wonContractorSum) * 100) / 100,
    wonContractorSum,
    /** Все статьи расходов за месяцы периода — вычтены из прибыли */
    expensesSum,
    courierCostsSum,
    // Сколько заказов дало выручку периода (приняты в работу)
    wonCount,
    avgCheck: wonCount ? Math.round(wonAmount / wonCount) : 0,
    paymentsSum: paymentsAgg._sum.amount?.toNumber() ?? 0,
    newClients,
    clientsTotal,
    overdueTasks,
    tasksOpen,
    askReviewCount,
    // Упущенная выручка: сколько денег унесли отказы
    lostAmount: lostAgg._sum.amount?.toNumber() ?? 0,
    lostCount: lostAgg._count._all,
    // Кросс-маркетинг и программа лояльности — для сервисных плиток
    collabsActive,
    loyaltyMembers: loyaltyAgg._count._all,
    loyaltyBalance: loyaltyAgg._sum.balance ?? 0,
    npsScore: npsValue(npsRows.map((r) => r.npsScore as number)),
    npsAnswers: npsRows.length,
    // Среднее время первого ответа клиенту, минуты
    avgResponseMin,
    responseSamples: replyMin.length,
  });
});

// Динамика выручки (принятые заказы по дате приёмки): последние 12 месяцев
// или заданный период. ?granularity=day — группировка по дням (для коротких
// периодов); ключ в поле month остаётся "ГГГГ-ММ" либо "ГГГГ-ММ-ДД".
analytics.get("/revenue-by-month", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const granularity = c.req.query("granularity") === "day" ? "day" : "month";
  const defaultFrom = new Date();
  defaultFrom.setUTCMonth(defaultFrom.getUTCMonth() - 11, 1);
  defaultFrom.setUTCHours(0, 0, 0, 0);

  const rows = await prisma.deal.findMany({
    where: {
      stage: { kind: { not: "LOST" } },
      acceptedAt: hasPeriod ? p : { gte: defaultFrom },
    },
    select: { acceptedAt: true, amount: true },
  });

  const byKey = new Map<string, { revenue: number; count: number }>();
  for (const r of rows) {
    if (!r.acceptedAt) continue;
    const key = dateKey(r.acceptedAt, granularity);
    const acc = byKey.get(key) ?? { revenue: 0, count: 0 };
    acc.revenue += r.amount.toNumber();
    acc.count += 1;
    byKey.set(key, acc);
  }
  const data = [...byKey.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      revenue: Math.round(v.revenue * 100) / 100,
      count: v.count,
    }));
  return c.json(data);
});

// Выручка и сделки по источникам привлечения
analytics.get("/by-source", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const [groups, sources] = await Promise.all([
    prisma.deal.groupBy({
      by: ["sourceId"],
      where: {
        stage: { kind: "WON" },
        ...(hasPeriod ? { closedAt: p } : {}),
      },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.leadSource.findMany(),
  ]);
  const nameById = new Map(sources.map((s) => [s.id, s]));
  return c.json(
    groups
      .map((g) => ({
        sourceId: g.sourceId,
        name: g.sourceId
          ? (nameById.get(g.sourceId)?.name ?? "—")
          : "Без источника",
        color: g.sourceId ? (nameById.get(g.sourceId)?.color ?? null) : null,
        revenue: g._sum.amount?.toNumber() ?? 0,
        count: g._count._all,
      }))
      .sort((a, b) => b.revenue - a.revenue),
  );
});

// KPI по ответственным менеджерам
analytics.get("/by-owner", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const [groups, users] = await Promise.all([
    prisma.deal.groupBy({
      by: ["ownerId"],
      where: {
        stage: { kind: "WON" },
        ...(hasPeriod ? { closedAt: p } : {}),
      },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.user.findMany({ select: { id: true, name: true } }),
  ]);
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  return c.json(
    groups
      .map((g) => ({
        ownerId: g.ownerId,
        name: g.ownerId
          ? (nameById.get(g.ownerId) ?? "—")
          : "Без ответственного",
        revenue: g._sum.amount?.toNumber() ?? 0,
        count: g._count._all,
      }))
      .sort((a, b) => b.revenue - a.revenue),
  );
});

// Распределение сделок по этапам воронки (для отчёта-«воронки»)
analytics.get("/funnel", async (c) => {
  const pipelineId = c.req.query("pipelineId");
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;

  const stages = await prisma.stage.findMany({
    where: pipelineId ? { pipelineId } : {},
    orderBy: [{ position: "asc" }],
    include: { pipeline: { select: { id: true, name: true } } },
  });
  const groups = await prisma.deal.groupBy({
    by: ["stageId"],
    where: {
      ...(pipelineId ? { pipelineId } : {}),
      ...(hasPeriod ? { createdAt: p } : {}),
    },
    _sum: { amount: true },
    _count: { _all: true },
  });
  const byStage = new Map(groups.map((g) => [g.stageId, g]));
  const rank = (k: string) => (k === "OPEN" ? 0 : k === "WON" ? 1 : 2);
  return c.json(
    stages
      .sort((a, b) => rank(a.kind) - rank(b.kind) || a.position - b.position)
      .map((s) => ({
        stageId: s.id,
        name: s.name,
        kind: s.kind,
        color: s.color,
        pipeline: s.pipeline.name,
        count: byStage.get(s.id)?._count._all ?? 0,
        amount: byStage.get(s.id)?._sum.amount?.toNumber() ?? 0,
      })),
  );
});

// Топ позиций каталога по выручке (в выигранных сделках)
analytics.get("/top-products", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const groups = await prisma.dealItem.groupBy({
    by: ["productId"],
    where: {
      deal: {
        stage: { kind: "WON" },
        ...(hasPeriod ? { closedAt: p } : {}),
      },
    },
    _sum: { lineTotal: true, quantity: true },
    _count: { _all: true },
  });
  const products = await prisma.product.findMany({
    where: { id: { in: groups.map((g) => g.productId) } },
    select: { id: true, name: true, unit: true },
  });
  const byId = new Map(products.map((pr) => [pr.id, pr]));
  return c.json(
    groups
      .map((g) => ({
        productId: g.productId,
        name: byId.get(g.productId)?.name ?? "—",
        unit: byId.get(g.productId)?.unit ?? null,
        revenue: g._sum.lineTotal?.toNumber() ?? 0,
        quantity: g._sum.quantity?.toNumber() ?? 0,
        deals: g._count._all,
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 20),
  );
});

/**
 * Окупаемость рекламы для дашборда: расходы на рекламу, ROMI, стоимость лида
 * и клиента. Расходы берутся из учёта (Expense) и хранятся помесячно, поэтому
 * период сравнивается целыми месяцами («ГГГГ-ММ»). Лид = сделка, созданная за
 * период; новый клиент = карточка, заведённая за период (повторный заказ
 * денег на привлечение не стоил). Формулы — в lib/marketing.ts.
 */
analytics.get("/marketing", async (c) => {
  const p = period(c);
  const hasPeriod = Object.keys(p).length > 0;
  const fromYM = c.req.query("from")?.slice(0, 7);
  const toYM = c.req.query("to")?.slice(0, 7);

  const [leads, newClients, wonAgg, expenseRows] = await Promise.all([
    prisma.deal.count({ where: hasPeriod ? { createdAt: p } : {} }),
    prisma.client.count({ where: hasPeriod ? { createdAt: p } : {} }),
    prisma.deal.aggregate({
      where: {
        stage: { kind: "WON" },
        ...(hasPeriod ? { closedAt: p } : { closedAt: { not: null } }),
      },
      _sum: { amount: true },
    }),
    prisma.expense.findMany({
      where:
        fromYM || toYM
          ? {
              period: {
                ...(fromYM ? { gte: fromYM } : {}),
                ...(toYM ? { lte: toYM } : {}),
              },
            }
          : {},
      select: { category: true, amount: true, sourceId: true },
    }),
  ]);

  const revenue = wonAgg._sum.amount?.toNumber() ?? 0;
  const totals = marketingTotals(
    expenseRows.map((e) => ({
      category: e.category,
      amount: e.amount.toNumber(),
      sourceId: e.sourceId,
    })),
    { revenue, leads, newClients },
  );

  return c.json({ ...totals, revenue, leads, newClients });
});

// ─────────────── Скорость ответа и качество диалогов ───────────────
// Кто из каналов «Диалогов» считается заявкой. Спам, сотрудники и подрядчики
// в статистику скорости ответа не идут: отвечать им в норматив никто не обязан.
const LEAD_COUNTED_KINDS = ["LEAD", "CLIENT", "OTHER"] as const;

/**
 * Скорость ответа на заявку. Время первого ответа = от первого входящего
 * сообщения до первого исходящего по диалогу. Считаем по диалогам за период:
 * среднее и медиана, разбивка по каналам, а также сколько диалогов «висит без
 * ответа» прямо сейчас и как долго.
 *
 * Время считаем в рабочих часах приёма (10:00–20:00 МСК) — по решению
 * владельца (доработка 6, п. 11): ночь и раннее утро в норматив не входят,
 * иначе заявка в 23:40 портит показатель смены, которая её не видела.
 * «Ждёт сейчас» — тоже в рабочих минутах.
 */
analytics.get("/response-time", async (c) => {
  const createdAt = period(c);
  const hasPeriod = Object.keys(createdAt).length > 0;

  const convos = await prisma.conversation.findMany({
    where: {
      kind: { in: [...LEAD_COUNTED_KINDS] },
      ...(hasPeriod ? { createdAt } : {}),
    },
    select: {
      id: true,
      channel: true,
      lastMessageAt: true,
      lastDirection: true,
      closed: true,
    },
  });
  const channelOf = new Map(convos.map((cv) => [cv.id, cv.channel]));
  const ids = convos.map((cv) => cv.id);

  const messages = ids.length
    ? await prisma.message.findMany({
        where: { conversationId: { in: ids } },
        select: { conversationId: true, direction: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];

  // Первое входящее и первое исходящее после него по каждому диалогу
  const firstIn = new Map<string, number>();
  const firstOut = new Map<string, number>();
  for (const m of messages) {
    const t = m.createdAt.getTime();
    if (m.direction === "IN") {
      if (!firstIn.has(m.conversationId)) firstIn.set(m.conversationId, t);
    } else {
      const started = firstIn.get(m.conversationId);
      if (started != null && t >= started && !firstOut.has(m.conversationId)) {
        firstOut.set(m.conversationId, t);
      }
    }
  }

  const respByConvo = new Map<string, number>(); // рабочих минут до ответа
  let unanswered = 0;
  for (const [cid, started] of firstIn) {
    const answered = firstOut.get(cid);
    if (answered != null)
      respByConvo.set(
        cid,
        workingMinutesBetween(new Date(started), new Date(answered)),
      );
    else unanswered++;
  }

  const toMin = (minutes: number) => Math.round(minutes);
  const all = [...respByConvo.values()];
  const avgMinutes = all.length
    ? toMin(all.reduce((a, b) => a + b, 0) / all.length)
    : 0;
  const sortedResp = [...all].sort((a, b) => a - b);
  const medianMinutes = sortedResp.length
    ? toMin(sortedResp[Math.floor(sortedResp.length / 2)] ?? 0)
    : 0;

  const chMap = new Map<string, number[]>();
  for (const [cid, minutes] of respByConvo) {
    const ch = channelOf.get(cid) ?? "OTHER";
    const arr = chMap.get(ch);
    if (arr) arr.push(minutes);
    else chMap.set(ch, [minutes]);
  }
  const byChannel = [...chMap.entries()]
    .map(([channel, arr]) => ({
      channel,
      answered: arr.length,
      avgMinutes: toMin(arr.reduce((a, b) => a + b, 0) / arr.length),
    }))
    .sort((a, b) => a.avgMinutes - b.avgMinutes);

  // Сейчас без ответа: последнее сообщение входящее и диалог не закрыт
  const now = new Date();
  const waiting = convos
    .filter((cv) => cv.lastDirection === "IN" && !cv.closed)
    .map((cv) => workingMinutesBetween(cv.lastMessageAt, now))
    .sort((a, b) => b - a);

  return c.json({
    overall: {
      avgMinutes,
      medianMinutes,
      answered: all.length,
      unanswered,
    },
    byChannel,
    waitingNow: {
      count: waiting.length,
      maxWaitMinutes: waiting.length ? toMin(waiting[0] ?? 0) : 0,
    },
  });
});

/**
 * Качество обработки диалогов.
 *
 * Средняя скорость ответа по компании прячет главное: какие именно диалоги
 * провалены и кем. Здесь каждый диалог за период получает автооценку по
 * переписке (скорость первого ответа, темп, брошенность, доведение,
 * содержательность), а дальше — сводка по менеджерам и список худших диалогов,
 * которые стоит разобрать на планёрке. Правила оценки — в lib/dialogQuality.
 */
analytics.get("/dialog-quality", async (c) => {
  const createdAt = period(c);
  const hasPeriod = Object.keys(createdAt).length > 0;

  const convos = await prisma.conversation.findMany({
    where: {
      kind: { in: [...LEAD_COUNTED_KINDS] },
      ...(hasPeriod ? { createdAt } : {}),
    },
    select: {
      id: true,
      channel: true,
      contactName: true,
      clientId: true,
      kind: true,
      leadStatus: true,
      closed: true,
      createdAt: true,
      messages: {
        orderBy: { createdAt: "asc" },
        select: {
          direction: true,
          createdAt: true,
          text: true,
          author: true,
        },
      },
    },
    // Оценка считается в памяти, поэтому берём разумный срез, а не всё подряд
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  const scored = convos.map((cv) => ({
    id: cv.id,
    channel: cv.channel,
    contactName: cv.contactName,
    createdAt: cv.createdAt,
    manager: dialogOwner(cv.messages),
    quality: scoreDialog(cv.messages, {
      hasClient: !!cv.clientId,
      // Диалог доведён, если менеджер сдвинул стадию лида с «Нового»
      progressed: cv.leadStatus !== "NEW",
      closed: cv.closed,
    }),
  }));

  const overall = scored.length
    ? Math.round(
        scored.reduce((a, x) => a + x.quality.score, 0) / scored.length,
      )
    : 0;

  // Худшие диалоги — то, что стоит разобрать
  const worst = [...scored]
    .sort((a, b) => a.quality.score - b.quality.score)
    .slice(0, 10)
    .map((x) => ({
      id: x.id,
      channel: x.channel,
      contactName: x.contactName,
      manager: x.manager,
      score: x.quality.score,
      grade: x.quality.grade,
      firstResponseMin: x.quality.firstResponseMin,
      waiting: x.quality.waiting,
      hints: x.quality.hints,
    }));

  return c.json({
    overall,
    dialogs: scored.length,
    waiting: scored.filter((x) => x.quality.waiting).length,
    targetMinutes: TARGET_FIRST_RESPONSE_MIN,
    byManager: summarizeByManager(
      scored.map((x) => ({ manager: x.manager, quality: x.quality })),
    ),
    worst,
  });
});
