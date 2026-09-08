/**
 * Выгрузка для бухгалтерии и 1С (доработка 7, п. 10).
 *
 * Обмен односторонний и файлом. Встречная загрузка из 1С сюда не входит
 * намеренно: она требует поднятого веб-сервиса на стороне бухгалтерии и
 * сопоставления справочников, а задача звучала как «отдать данные». Файл
 * бухгалтер загружает в 1С сам обработкой «Загрузка из CommerceML».
 *
 * Сборка XML и CSV живёт в `lib/commerceml.ts` без prisma — формат проверяется
 * тестом, а этот роут только выбирает строки за период.
 */
import { dealAmount, paidTotal } from "@crmbase/shared";
import { Hono } from "hono";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import {
  type ExchangeDeal,
  type ExchangePayment,
  buildCommerceMl,
  buildDealsCsv,
  buildPaymentsCsv,
} from "../lib/commerceml";
import { parsePeriodDate } from "../lib/dates";
import { requireFeature } from "../lib/features";
import { readCompany } from "../lib/settings";

export const exchange = new Hono();

// Выгрузка содержит суммы и персональные данные клиентов целиком, поэтому
// доступ тот же, что к «Финансам»: владелец и руководитель.
exchange.use(
  "*",
  requireAuth,
  requireFeature("branches"),
  requireRole("ADMIN", "DIRECTOR"),
);

/** Границы периода: по умолчанию текущий месяц. */
function periodOf(c: { req: { query: (k: string) => string | undefined } }) {
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  if (from || to) return { from, to };

  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { from: start, to: undefined };
}

/**
 * Заказы периода в форме, понятной сборщику файлов.
 *
 * Берём закрытые успехом: бухгалтерию интересует реализация, а не всё, что
 * лежит в воронке. Сумма считается только функциями из `@crmbase/shared` —
 * второй формулы для тех же денег в проекте быть не должно.
 */
async function loadDeals(from?: Date, to?: Date): Promise<ExchangeDeal[]> {
  const rows = await prisma.deal.findMany({
    where: {
      stage: { kind: "WON" },
      closedAt: {
        not: null,
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      },
    },
    orderBy: { closedAt: "asc" },
    take: 5000,
    select: {
      id: true,
      number: true,
      createdAt: true,
      closedAt: true,
      amount: true,
      discount: true,
      stage: { select: { name: true } },
      branch: { select: { name: true } },
      client: {
        select: { id: true, name: true, phone: true, inn: true },
      },
      items: {
        select: {
          quantity: true,
          price: true,
          lineTotal: true,
          product: { select: { name: true } },
        },
      },
      payments: { select: { amount: true } },
    },
  });

  return rows.map((d) => ({
    id: d.id,
    number: d.number,
    createdAt: d.createdAt,
    closedAt: d.closedAt,
    amount: dealAmount(
      d.items.map((i) => ({ lineTotal: Number(i.lineTotal) })),
      Number(d.discount),
      Number(d.amount),
    ),
    paid: paidTotal(d.payments.map((p) => ({ amount: Number(p.amount) }))),
    clientId: d.client.id,
    clientName: d.client.name,
    clientPhone: d.client.phone,
    clientInn: d.client.inn,
    branchName: d.branch?.name ?? null,
    stageName: d.stage.name,
    items: d.items.map((i) => ({
      name: i.product.name,
      quantity: Number(i.quantity),
      price: Number(i.price),
      sum: Number(i.lineTotal),
    })),
  }));
}

async function loadPayments(
  from?: Date,
  to?: Date,
): Promise<ExchangePayment[]> {
  const rows = await prisma.payment.findMany({
    where: {
      ...(from || to
        ? {
            paidAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    },
    orderBy: { paidAt: "asc" },
    take: 10000,
    select: {
      id: true,
      paidAt: true,
      amount: true,
      method: true,
      deal: {
        select: {
          number: true,
          branch: { select: { name: true } },
          client: { select: { name: true } },
        },
      },
    },
  });

  return rows.map((p) => ({
    id: p.id,
    paidAt: p.paidAt,
    amount: Number(p.amount),
    method: p.method,
    dealNumber: p.deal.number,
    clientName: p.deal.client.name,
    branchName: p.deal.branch?.name ?? null,
  }));
}

/** Имя файла с периодом внутри — иначе в папке бухгалтера каша из выгрузок. */
function fileName(base: string, ext: string, from?: Date, to?: Date): string {
  const a = from ? from.toISOString().slice(0, 10) : "начало";
  const b = to ? to.toISOString().slice(0, 10) : "сегодня";
  return `${base}_${a}_${b}.${ext}`;
}

/**
 * Заголовок скачивания. Имя файла кириллическое, поэтому только в форме
 * `filename*=UTF-8''…`: в обычном `filename=` браузеры показывают кракозябры.
 */
function download(name: string, mime: string): Record<string, string> {
  return {
    "Content-Type": `${mime}; charset=utf-8`,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    "X-Content-Type-Options": "nosniff",
  };
}

/** Реализация в CommerceML 2 — основной формат для загрузки в 1С. */
exchange.get("/1c/deals.xml", async (c) => {
  const { from, to } = periodOf(c);
  const [company, deals] = await Promise.all([
    readCompany(),
    loadDeals(from, to),
  ]);

  const xml = buildCommerceMl({
    company: {
      name: company.name,
      legalName: company.legalName,
      inn: company.inn,
    },
    deals,
  });
  return new Response(xml, {
    headers: download(
      fileName("Реализация", "xml", from, to),
      "application/xml",
    ),
  });
});

/** Те же заказы таблицей — для проверки глазами перед загрузкой. */
exchange.get("/1c/deals.csv", async (c) => {
  const { from, to } = periodOf(c);
  const deals = await loadDeals(from, to);
  return new Response(buildDealsCsv(deals), {
    headers: download(fileName("Заказы", "csv", from, to), "text/csv"),
  });
});

/** Оплаты за период: по ним сверяют кассу и эквайринг. */
exchange.get("/1c/payments.csv", async (c) => {
  const { from, to } = periodOf(c);
  const payments = await loadPayments(from, to);
  return new Response(buildPaymentsCsv(payments), {
    headers: download(fileName("Оплаты", "csv", from, to), "text/csv"),
  });
});

/** Что попадёт в выгрузку — счётчики для экрана перед скачиванием. */
exchange.get("/1c/preview", async (c) => {
  const { from, to } = periodOf(c);
  const [deals, payments] = await Promise.all([
    loadDeals(from, to),
    loadPayments(from, to),
  ]);
  return c.json({
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    deals: deals.length,
    payments: payments.length,
    amount: Math.round(deals.reduce((acc, d) => acc + d.amount, 0) * 100) / 100,
    paid:
      Math.round(payments.reduce((acc, p) => acc + p.amount, 0) * 100) / 100,
  });
});
