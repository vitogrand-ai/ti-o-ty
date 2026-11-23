/**
 * Страница заказа для клиента (по ссылке, без входа).
 *
 * Менеджер шлёт одну ссылку вместо десяти сообщений «ну что там мои кеды»:
 * клиент видит, на каком этапе его вещь, когда она будет готова и сколько
 * осталось доплатить, — а вопрос задаёт прямо со страницы, и вопрос падает в
 * «Диалоги» как обычное входящее.
 *
 * Полноценный кабинет с паролем химчистке не нужен: человек приносит вещь
 * раз-другой в сезон и пароль заводить не станет. Поэтому доступ — по
 * неугадываемому токену в ссылке, а менеджер может ссылку отозвать.
 *
 * Наружу отдаём только поля из явного `select` ниже — это и есть граница
 * приватности. Сумма подрядчика, ФИО мастера, цех, заметки менеджера и причина
 * отказа сюда структурно попасть не могут. Сама вёрстка — в `lib/orderPage.ts`.
 */
import { Prisma } from "@prisma/client";
import { join } from "node:path";
import { fileResponse } from "../lib/fileServe";
import { cashbackFor } from "@crmbase/shared";
import { Hono } from "hono";
import { prisma } from "../db";
import { ingestIncoming } from "../lib/inbox";
import { orderPageBody } from "../lib/orderPage";
import { errorBody, page } from "../lib/publicPage";
import { allowHit, clientIp } from "../lib/rateLimit";
import { readCompany } from "../lib/settings";
import { getLoyaltySettings } from "../lib/loyalty";
import { publicReceipt } from "../lib/publicReceipt";

export const publicOrder = new Hono();

/** Открытий страницы с одного адреса: щедро для человека, перебор бессмыслен. */
const MAX_VIEWS = 120;
/** Вопросов с одного адреса за окно — чтобы форма не стала спам-каналом. */
const MAX_ASKS = 5;
/** И столько же с одной ссылки: иначе одна ссылка завалит менеджера. */
const MAX_ASKS_PER_LINK = 3;
const WINDOW_MS = 10 * 60_000;

/** Страницы с персональными данными не должны оседать в кешах по пути. */
const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Что уходит на страницу. Список полей — явный: он же граница приватности,
 * поэтому новое поле заказа не окажется снаружи само собой.
 */
const dealSelect = Prisma.validator<Prisma.DealSelect>()({
  attachments: {
    where: {
      publicVisible: true,
      kind: { in: ["BEFORE", "AFTER"] },
      mime: { in: ["image/jpeg", "image/png", "image/webp", "image/gif"] },
    },
    select: { id: true, kind: true },
    take: 2,
  },
  client: { select: { loyalty: { select: { id: true, balance: true } } } },
  id: true,
  number: true,
  amount: true,
  discount: true,
  deliveryCost: true,
  pickupCost: true,
  itemName: true,
  itemCategory: true,
  workCategory: true,
  itemBrand: true,
  itemColor: true,
  readyAt: true,
  deliveryType: true,
  deliveryAt: true,
  pickupAt: true,
  issueType: true,
  owner: { select: { name: true } },
  stage: { select: { id: true, name: true, kind: true, position: true } },
  pipeline: {
    select: {
      stages: { select: { id: true, name: true, kind: true, position: true } },
    },
  },
  items: {
    select: {
      quantity: true,
      lineTotal: true,
      note: true,
      itemName: true,
      product: { select: { name: true } },
    },
  },
  payments: {
    select: { amount: true, paidAt: true, method: true },
    orderBy: { paidAt: "asc" },
  },
});

type PublicDeal = Prisma.DealGetPayload<{ select: typeof dealSelect }>;

/** Prisma-запись → простые числа и даты для вёрстки (Decimal наружу не носим). */
function toPageData(d: PublicDeal) {
  return {
    number: d.number,
    photos: d.attachments,
    amount: Number(d.amount),
    discount: Number(d.discount),
    deliveryCost: d.deliveryCost == null ? null : Number(d.deliveryCost),
    pickupCost: d.pickupCost == null ? null : Number(d.pickupCost),
    itemName: d.itemName,
    itemCategory: d.itemCategory,
    workCategory: d.workCategory,
    itemBrand: d.itemBrand,
    itemColor: d.itemColor,
    readyAt: d.readyAt,
    deliveryType: d.deliveryType,
    deliveryAt: d.deliveryAt,
    pickupAt: d.pickupAt,
    issueType: d.issueType,
    ownerName: d.owner?.name ?? null,
    stage: d.stage
      ? { id: d.stage.id, name: d.stage.name, kind: d.stage.kind }
      : null,
    stages: d.pipeline?.stages ?? [],
    items: d.items.map((i) => ({
      productName: i.product.name,
      quantity: Number(i.quantity),
      lineTotal: Number(i.lineTotal),
      itemName: i.itemName,
      note: i.note,
    })),
    payments: d.payments.map((p) => ({
      amount: Number(p.amount),
      paidAt: p.paidAt,
    })),
  };
}

/** Страница заказа. */
publicOrder.get("/:token", async (c) => {
  const ip = clientIp((h) => c.req.header(h));
  if (!allowHit(`order-page:${ip}`, MAX_VIEWS, WINDOW_MS)) {
    return c.html(
      page(errorBody("Слишком много запросов. Попробуйте позже.")),
      429,
    );
  }

  const company = await readCompany();
  const deal = await prisma.deal.findUnique({
    where: { publicToken: c.req.param("token") },
    select: dealSelect,
  });
  if (!deal) {
    return c.html(
      page(errorBody("Ссылка не найдена или устарела.", company), "Заказ"),
      404,
    );
  }

  // Счётчик открытий — менеджеру видно, дошла ли ссылка до клиента.
  await prisma.deal.update({
    where: { id: deal.id },
    data: { publicViewCount: { increment: 1 }, publicViewedAt: new Date() },
  });

  const cfg = await getLoyaltySettings();
  const redeemed = deal.payments
    .filter((p) => p.method === "BONUS")
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const earned = await prisma.loyaltyTxn.findFirst({
    where: { dealId: deal.id, type: "EARN" },
    select: { amount: true },
  });
  return c.html(
    page(
      orderPageBody(
        {
          ...toPageData(deal),
          cashback:
            earned?.amount ??
            cashbackFor(
              Math.max(0, Number(deal.amount) - redeemed),
              undefined,
              cfg,
            ),
          cashbackAwarded: !!earned,
          loyaltyBalance: deal.client.loyalty?.balance ?? 0,
          loyaltyExpiry: deal.client.loyalty
            ? await prisma.loyaltyTxn.findMany({
                where: {
                  accountId: deal.client.loyalty.id,
                  remaining: { gt: 0 },
                  expiresAt: { gt: new Date() },
                },
                select: { remaining: true, expiresAt: true },
                orderBy: { expiresAt: "asc" },
              })
            : [],
        },
        c.req.param("token"),
        company,
      ),
      `Заказ № ${deal.number}`,
    ),
    200,
    NO_STORE,
  );
});

/**
 * Вопрос со страницы заказа. Заводим обычное входящее в «Диалоги»: вопрос
 * приходит к менеджеру вместе со всей перепиской, а не в отдельный ящик, и
 * попадает в счётчик непрочитанных.
 */
publicOrder.get("/:token/receipt", async (c) => {
  const ip = clientIp((h) => c.req.header(h));
  if (!allowHit("order-receipt:" + ip, MAX_VIEWS, WINDOW_MS))
    return c.text("Попробуйте позже", 429);
  const deal = await prisma.deal.findUnique({
    where: { publicToken: c.req.param("token") },
    select: dealSelect,
  });
  if (!deal) return c.text("Квитанция не найдена или ссылка отозвана", 404);
  return c.html(
    publicReceipt(toPageData(deal), await readCompany()),
    200,
    NO_STORE,
  );
});

publicOrder.post("/:token/ask", async (c) => {
  const ip = clientIp((h) => c.req.header(h));
  const token = c.req.param("token");
  // Два счётчика: по адресу отправителя и по самой ссылке — иначе одна
  // разосланная ссылка превращается в канал спама менеджеру.
  if (
    !allowHit(`order-ask:${ip}`, MAX_ASKS, WINDOW_MS) ||
    !allowHit(`order-ask-link:${token}`, MAX_ASKS_PER_LINK, WINDOW_MS)
  ) {
    return c.json({ error: "Слишком много обращений. Позвоните нам." }, 429);
  }

  const body = await c.req
    .json<{ text?: string; phone?: string }>()
    .catch(() => ({}) as { text?: string; phone?: string });
  const text = (body.text ?? "").trim().slice(0, 1000);
  const phone = (body.phone ?? "").trim().slice(0, 40);
  if (text.length < 3) return c.json({ error: "Напишите вопрос" }, 400);

  const deal = await prisma.deal.findUnique({
    where: { publicToken: token },
    select: {
      id: true,
      number: true,
      clientId: true,
      client: { select: { name: true, phone: true } },
    },
  });
  if (!deal) return c.json({ error: "Не найдено" }, 404);

  await ingestIncoming({
    channel: "WEB",
    // Все вопросы по одному заказу — в один диалог, чтобы переписка не дробилась
    externalId: `deal:${deal.id}`,
    contactName: deal.client?.name ?? `Заказ № ${deal.number}`,
    contactHandle: deal.client?.phone ?? undefined,
    // Диалог привязываем к клиенту ЗАКАЗА, а не к телефону из формы: чужой
    // номер увёл бы переписку в чужую карточку.
    clientId: deal.clientId,
    text: [
      `Вопрос со страницы заказа № ${deal.number}`,
      phone ? `Телефон для связи: ${phone}` : "",
      "",
      text,
    ]
      .filter(Boolean)
      .join("\n"),
  });

  return c.json({ ok: true });
});

/** Приватные вложения не доступны через этот маршрут. Отзыв токена отзывает и доступ к фото. */
publicOrder.get("/:token/photos/:id", async (c) => {
  const deal = await prisma.deal.findUnique({
    where: { publicToken: c.req.param("token") },
    select: { id: true },
  });
  if (!deal) return c.text("Ссылка недействительна", 404);
  const att = await prisma.dealAttachment.findFirst({
    where: {
      id: c.req.param("id"),
      dealId: deal.id,
      publicVisible: true,
      kind: { in: ["BEFORE", "AFTER"] },
      mime: { in: ["image/jpeg", "image/png", "image/webp", "image/gif"] },
    },
  });
  if (!att) return c.text("Фото не найдено", 404);
  const f = Bun.file(join(process.cwd(), "uploads", "deals", att.path));
  if (!(await f.exists())) return c.text("Фото не найдено", 404);
  const response = fileResponse(f, { mime: att.mime, name: "photo" });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
});
