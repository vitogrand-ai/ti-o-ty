import { syncDeliveryQueue } from "../lib/revision9";
import { isFeatureOn } from "../lib/features";
/**
 * Сделки — центральная сущность CRM.
 * Сумма сделки считается на сервере (@crmbase/shared: dealAmount):
 * из позиций каталога (снапшот цен) минус скидка, либо вручную, если позиций нет.
 */
import { randomUUID } from "node:crypto";
import { mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  needsSource,
  bulkStageInput,
  dealAmount,
  dealInput,
  dealStageUpdate,
  itemCategoryFor,
  lineTotal,
  inviteDiscountFor,
  normalizeBrand,
  paymentMethodFor,
  paymentInput,
  subtotalOf,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAuth, requireRole, requireStaff } from "../auth";
import { sendTelegramFiles, telegramConfigured } from "../connectors/telegram";
import { prisma } from "../db";
import { scheduleAfterSale } from "../lib/afterSale";
import { scheduleCareDeal, recordCareStage } from "../lib/customerCare";
import { parsePeriodDate } from "../lib/dates";
import { fileResponse } from "../lib/fileServe";
import { log } from "../lib/log";
import { parsePaging } from "../lib/paging";
import {
  awardForDeal,
  getLoyaltySettings,
  pendingInviteDiscount,
  revokeForDeal,
  useInviteDiscount,
} from "../lib/loyalty";
import { newPortalToken } from "../lib/portal";
import { sendOrderCard } from "../lib/telegramCard";
import { serialize } from "../lib/serialize";
import { readCompany } from "../lib/settings";
// ─── Доработка 7 (за флагами; при выключенном модуле вызовы ничего не делают) ───
import { autoReceiptForPayment } from "../lib/fiscal";
import { notifyStageChanged } from "../lib/notify";
import { writeOffForDeal } from "../lib/stock";

export const deals = new Hono();

function sourceConflict() {
  return new HTTPException(409, {
    res: Response.json(
      { error: "Перед успехом или отказом заполните источник клиента" },
      { status: 409 },
    ),
  });
}

deals.use("*", requireAuth, requireStaff);

// Каталог хранения вложений сделок
const UPLOAD_DIR = join(process.cwd(), "uploads", "deals");
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 МБ, включая видео

// Правка меток вложения: тип фото (BEFORE/AFTER, пусто — обычный файл)
// и подпись изделия, к которому фото относится
const attachmentPatch = z.object({
  publicVisible: z.boolean().optional(),
  kind: z.enum(["BEFORE", "AFTER"]).nullable().optional(),
  itemLabel: z.string().max(200).nullable().optional(),
});

// Отправка фото заказа в рабочую группу Telegram: либо целиком секция
// («до»/«после»), либо перечисленные вложения
const telegramSendInput = z.object({
  kind: z.enum(["BEFORE", "AFTER"]).optional(),
  attachmentIds: z.array(z.string().min(1)).max(50).optional(),
});

const dealInclude = {
  workshopAllocations: { select: { id: true } },
  tasks: {
    where: { done: false },
    select: { id: true, title: true, dueDate: true, done: true },
    take: 50,
  },
  client: { select: { id: true, name: true, phone: true, company: true } },
  stage: true,
  pipeline: { select: { id: true, name: true } },
  source: { select: { id: true, name: true, color: true } },
  owner: { select: { id: true, name: true } },
  items: {
    include: {
      product: {
        select: {
          id: true,
          name: true,
          unit: true,
          // Категория услуги — печатается в квитанции в разделе «Услуга»
          category: { select: { id: true, name: true, slug: true } },
        },
      },
    },
  },
  payments: { orderBy: { paidAt: "desc" as const } },
} as const;

/**
 * Момент, с которого заказ считается выручкой (доработка 6, п. 3).
 *
 * Владелец считает выручку не с закрытия сделки, а с приёмки изделия: вещь
 * приняли — деньги заработаны. Этап приёмки помечен в воронке флагом
 * `revenueStart`; всё, что стоит правее него (включая финальные), тоже
 * «принято». Проставляем один раз: возврат карточки назад дату не сбрасывает,
 * иначе выручка прошлого месяца менялась бы задним числом.
 */
type StageLike = { pipelineId: string; kind: string; position: number };

/** Дошёл ли этап до приёмки (или дальше по воронке). */
async function reachedAcceptance(stage: StageLike): Promise<boolean> {
  const accept = await prisma.stage.findFirst({
    where: { pipelineId: stage.pipelineId, revenueStart: true },
    select: { position: true },
  });
  if (!accept) return false;
  // Отказ приёмкой не считается: вещь вернули клиенту, деньгами она не стала
  if (stage.kind === "LOST") return false;
  return stage.kind === "WON" || stage.position >= accept.position;
}

/** Патч для новой сделки: дата приёмки, если её заводят сразу на приёмке. */
async function acceptedFor(stage: StageLike): Promise<{ acceptedAt?: Date }> {
  return (await reachedAcceptance(stage)) ? { acceptedAt: new Date() } : {};
}

/** Патч при переносе карточки: дату ставим один раз и назад не сбрасываем. */
async function acceptedPatch(
  dealId: string,
  stage: StageLike,
): Promise<{ acceptedAt?: Date }> {
  if (!(await reachedAcceptance(stage))) return {};
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { acceptedAt: true },
  });
  return deal?.acceptedAt ? {} : { acceptedAt: new Date() };
}

/** Воронка/этап для новой сделки: явный stageId или первый этап воронки по умолчанию. */
async function resolveStage(stageId?: string) {
  if (stageId) {
    const stage = await prisma.stage.findUnique({ where: { id: stageId } });
    if (!stage) return null;
    return stage;
  }
  const pipeline =
    (await prisma.pipeline.findFirst({ where: { isDefault: true } })) ??
    (await prisma.pipeline.findFirst({
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    }));
  if (!pipeline) return null;
  return prisma.stage.findFirst({
    where: { pipelineId: pipeline.id, kind: "OPEN" },
    orderBy: { position: "asc" },
  });
}

/**
 * Позиции с ценой-снапшотом: если цена не передана — берём текущую из каталога.
 * Возвращает null, если какая-то позиция ссылается на несуществующий продукт.
 */
/**
 * Поля заказа (изделие/доставка/подрядчик) — общие для create и update.
 *
 * `fallbackItem` — название первой вещи заказа: из него выводим категорию
 * изделия, если менеджер не выбрал её руками. «Кроссовки» → «Обувь».
 */
function orderFields(
  i: import("@crmbase/shared").DealInput,
  fallbackItem?: string | null,
) {
  return {
    itemName: i.itemName || null,
    itemCategory:
      i.itemCategory || itemCategoryFor(i.itemName || fallbackItem) || null,
    workCategory: i.workCategory || null,
    deliveryType: i.deliveryType || null,
    deliveryAddress: i.deliveryAddress || null,
    deliveryCost: i.deliveryCost ?? null,
    deliveryAt: i.deliveryAt ?? null,
    pickupAt: i.pickupAt ?? null,
    pickupCost: i.pickupCost ?? null,
    paymentType: i.paymentType || null,
    readyAt: i.readyAt ?? null,
    issueType: i.issueType || null,
    askReview: i.askReview ?? false,
    contractorName: i.contractorName || null,
    contractorOrderNo: i.contractorOrderNo || null,
    masterName: i.masterName || null,
    contractorSum: i.contractorSum ?? null,
    itemColor: i.itemColor || null,
    itemBrand: i.itemBrand || null,
    ownWorkshop: i.ownWorkshop ?? false,
    workshopId: i.workshopId || null,
  };
}

/**
 * Название заказа: в форме поля больше нет (убрано по правкам заказчика),
 * поэтому собираем его сами — «кеды белые · Иванов». Если изделие не указано,
 * остаётся имя клиента, чтобы в списках заказ было видно по кому он.
 */
async function buildTitle(
  i: import("@crmbase/shared").DealInput,
  summary?: {
    itemName: string | null;
    itemColor: string | null;
    itemBrand: string | null;
  },
): Promise<string> {
  const manual = (i.title ?? "").trim();
  if (manual) return manual.slice(0, 200);

  const client = await prisma.client.findUnique({
    where: { id: i.clientId },
    select: { name: true },
  });
  // Изделие берём из позиций заказа, а если их нет — из полей сделки
  const item = summary?.itemName ? summary : i;
  const parts = [
    [item.itemName, item.itemBrand, item.itemColor].filter(Boolean).join(" "),
    client?.name,
  ].filter(Boolean);
  return (parts.join(" · ") || "Заказ").slice(0, 200);
}

async function buildItems(
  items: {
    selfCleaned?: boolean;
    repaired?: boolean;
    painted?: boolean;
    productId: string;
    quantity: number;
    price?: number;
    note?: string;
    itemName?: string;
    itemColor?: string;
    itemBrand?: string;
  }[],
) {
  if (items.length === 0) return [];
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    select: { id: true, price: true },
  });
  const priceById = new Map(products.map((p) => [p.id, p.price.toNumber()]));
  const built = [];
  for (const i of items) {
    const base = priceById.get(i.productId);
    if (base === undefined) return null;
    const price = i.price ?? base;
    const brand = (i.itemBrand ?? "").trim();
    built.push({
      selfCleaned: i.selfCleaned ?? false,
      repaired: i.repaired ?? false,
      painted: i.painted ?? false,
      productId: i.productId,
      quantity: i.quantity,
      price,
      lineTotal: lineTotal(price, i.quantity),
      note: i.note || null,
      itemName: i.itemName?.trim() || null,
      itemColor: i.itemColor?.trim() || null,
      // «найк» → «Nike»: канон определяем на сервере, чтобы одинаковое
      // написание было и при вводе через API, и из формы.
      itemBrand: brand ? (normalizeBrand(brand) ?? brand) : null,
    });
  }
  return built;
}

/**
 * Сводка изделий заказа для списков, канбана и квитанции: берём первую позицию,
 * а если вещей несколько — добавляем «+N». Поля Deal.item* остаются
 * денормализованной копией, чтобы списки не тянули позиции каждой сделки.
 */
function itemSummary(
  built: {
    itemName: string | null;
    itemColor: string | null;
    itemBrand: string | null;
  }[],
): {
  itemName: string | null;
  itemColor: string | null;
  itemBrand: string | null;
} {
  const filled = built.filter((b) => b.itemName || b.itemBrand || b.itemColor);
  if (filled.length === 0)
    return { itemName: null, itemColor: null, itemBrand: null };
  const first = filled[0];
  const rest = filled.length - 1;
  return {
    itemName: first.itemName
      ? `${first.itemName}${rest > 0 ? ` +${rest}` : ""}`
      : null,
    itemColor: first.itemColor,
    itemBrand: first.itemBrand,
  };
}

/**
 * Подсказки для полей изделия: что уже вводили раньше.
 * ?field=item|brand|color, ?q= — начало ввода. Дополняет статические справочники
 * из @crmbase/shared живыми данными мастерской.
 */
deals.get("/suggest", async (c) => {
  const field = c.req.query("field");
  const q = (c.req.query("q") ?? "").trim();
  const column =
    field === "brand"
      ? "itemBrand"
      : field === "color"
        ? "itemColor"
        : "itemName";

  const rows = await prisma.dealItem.groupBy({
    by: [column],
    where: {
      [column]: q
        ? { contains: q, mode: "insensitive" as const }
        : { not: null },
    },
    _count: { _all: true },
    orderBy: { _count: { [column]: "desc" } },
    take: 8,
  });
  return c.json(
    rows
      .map((r) => (r as Record<string, unknown>)[column])
      .filter((v): v is string => typeof v === "string" && v.length > 0),
  );
});

// Список сделок с фильтрами; ответ { data, total, totalSum } для футера таблицы.
deals.get("/", async (c) => {
  const q = c.req.query();
  const where = {
    ...(q.pipelineId ? { pipelineId: q.pipelineId } : {}),
    ...(q.stageId ? { stageId: q.stageId } : {}),
    ...(q.clientId ? { clientId: q.clientId } : {}),
    ...(q.ownerId ? { ownerId: q.ownerId } : {}),
    ...(q.search
      ? {
          OR: [
            { title: { contains: q.search, mode: "insensitive" as const } },
            {
              client: {
                name: { contains: q.search, mode: "insensitive" as const },
              },
            },
            ...(Number.isFinite(parseInt(q.search, 10))
              ? [{ number: parseInt(q.search, 10) }]
              : []),
          ],
        }
      : {}),
    ...(q.from || q.to
      ? {
          createdAt: {
            ...(parsePeriodDate(q.from)
              ? { gte: parsePeriodDate(q.from) }
              : {}),
            ...(parsePeriodDate(q.to) ? { lte: parsePeriodDate(q.to) } : {}),
          },
        }
      : {}),
  };

  const { take, skip } = parsePaging((k) => c.req.query(k), 1000);
  const [data, total, sum] = await Promise.all([
    prisma.deal.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: dealInclude,
      take,
      skip,
    }),
    prisma.deal.count({ where }),
    prisma.deal.aggregate({ where, _sum: { amount: true } }),
  ]);
  return c.json({
    data: serialize(data),
    total,
    totalSum: sum._sum.amount?.toNumber() ?? 0,
  });
});

deals.get("/:id", async (c) => {
  const deal = await prisma.deal.findUnique({
    where: { id: c.req.param("id") },
    include: {
      ...dealInclude,
      tasks: { orderBy: [{ done: "asc" }, { dueDate: "asc" }] },
      attachments: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!deal) return c.json({ error: "Сделка не найдена" }, 404);
  return c.json(serialize(deal));
});

/**
 * Довести оплату по сделке до суммы `paid` из формы заказа.
 *
 * Поле в карточке показывает итог, а платёж пишем только на разницу — иначе
 * повторное сохранение сделки задваивало бы кассу. Уменьшить сумму этим полем
 * нельзя: оплаты — журнал, лишний платёж удаляют в карточке вручную.
 */
async function syncPayment(
  dealId: string,
  paid: number | undefined,
  paymentType: string | null | undefined,
): Promise<void> {
  if (paid === undefined) return;
  const sum = await prisma.payment.aggregate({
    where: { dealId },
    _sum: { amount: true },
  });
  const current = Number(sum._sum.amount ?? 0);
  const delta = Math.round((paid - current) * 100) / 100;
  if (delta <= 0) return;
  await prisma.payment.create({
    data: {
      dealId,
      amount: delta,
      method: paymentMethodFor(paymentType),
      note: "Оплата из карточки заказа",
    },
  });
}

deals.post("/", zValidator("json", dealInput), async (c) => {
  const i = c.req.valid("json");
  const selectedClient = await prisma.client.findUnique({
    where: { id: i.clientId },
    select: { mergedIntoId: true },
  });
  if (selectedClient?.mergedIntoId)
    return c.json(
      {
        error: "Клиент объединён. Выберите основную карточку",
        clientId: selectedClient.mergedIntoId,
      },
      409,
    );

  const stage = await resolveStage(i.stageId || undefined);
  if (!stage) {
    return c.json(
      { error: "Этап не найден. Создайте воронку в настройках" },
      400,
    );
  }
  if (needsSource(stage.kind, i.sourceId))
    return c.json(
      { error: "Перед успехом или отказом заполните источник клиента" },
      409,
    );
  const items = await buildItems(i.items);
  if (items === null) {
    return c.json({ error: "Позиция каталога не найдена" }, 400);
  }

  const summary = itemSummary(items);

  // Скидка приглашённому другу срабатывает сама — в первом же заказе и один
  // раз. Свою скидку менеджера не перебиваем: она приоритетнее.
  const invite =
    i.discount > 0 || items.length === 0
      ? null
      : await pendingInviteDiscount(prisma, i.clientId);
  const inviteRub = invite
    ? inviteDiscountFor(
        subtotalOf(items),
        invite.pct,
        await getLoyaltySettings(),
      )
    : 0;
  const discount = inviteRub > 0 ? inviteRub : i.discount;

  const created = await prisma.$transaction(async (tx) => {
    const created = await tx.deal.create({
      data: {
        title: await buildTitle(i, summary),
        clientId: i.clientId,
        pipelineId: stage.pipelineId,
        stageId: stage.id,
        sourceId: i.sourceId || null,
        ownerId: i.ownerId || null,
        amount: dealAmount(items, discount, i.amount),
        discount,
        expectedCloseDate: i.expectedCloseDate ?? null,
        notes: i.notes || null,
        closedAt: stage.kind === "OPEN" ? null : new Date(),
        // Заказ могли завести сразу на приёмке — тогда выручка идёт с этой минуты
        ...(await acceptedFor(stage)),
        items: { create: items },
        ...orderFields(i, items[0]?.itemName),
        // Сводка изделий из позиций перекрывает поля сделки (форма шлёт их в позициях)
        ...(summary.itemName ? summary : {}),
      },
      include: dealInclude,
    });
    await recordCareStage(tx, created.id, stage.id, created.stageEnteredAt);
    return created;
  });
  if (invite && inviteRub > 0)
    await useInviteDiscount(prisma, invite.accountId, created.id);
  if (await isFeatureOn("delivery"))
    await syncDeliveryQueue(created.id).catch((err) =>
      log("error", {
        event: "deliverySyncFailed",
        dealId: created.id,
        err: String(err),
      }),
    );
  await syncPayment(created.id, i.paid, i.paymentType);
  await onDealStage(created.id, stage, c.get("user").name);
  // Платёж мог появиться после создания — отдаём карточку уже с ним
  const withPayment = await prisma.deal.findUnique({
    where: { id: created.id },
    include: dealInclude,
  });
  return c.json(serialize(withPayment ?? created), 201);
});

deals.put("/:id", zValidator("json", dealInput), async (c) => {
  const id = c.req.param("id");
  const i = c.req.valid("json");
  const selectedClient = await prisma.client.findUnique({
    where: { id: i.clientId },
    select: { mergedIntoId: true },
  });
  if (selectedClient?.mergedIntoId)
    return c.json(
      {
        error: "Клиент объединён. Выберите основную карточку",
        clientId: selectedClient.mergedIntoId,
      },
      409,
    );

  const existing = await prisma.deal.findUnique({
    where: { id },
    select: {
      id: true,
      stageId: true,
      pipelineId: true,
      stage: { select: { kind: true } },
    },
  });
  if (!existing) return c.json({ error: "Сделка не найдена" }, 404);

  if (needsSource(existing.stage.kind, i.sourceId))
    return c.json(
      { error: "У финального заказа нельзя удалить источник клиента" },
      409,
    );

  // Этап через PUT не меняем (для этого PATCH /:id/stage) — но допускаем
  // передачу текущего stageId без эффекта.
  const items = await buildItems(i.items);
  if (items === null) {
    return c.json({ error: "Позиция каталога не найдена" }, 400);
  }

  const summary = itemSummary(items);
  const title = await buildTitle(i, summary);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Deal" WHERE "id" = ${id} FOR UPDATE`;
    const current = await tx.deal.findUniqueOrThrow({
      where: { id },
      include: { stage: true },
    });
    if (needsSource(current.stage.kind, i.sourceId)) throw sourceConflict();
    const allocations = await tx.workshopAllocation.count({
      where: { dealId: id },
    });
    if (
      allocations &&
      ((i.workshopId || null) !== current.workshopId ||
        Number(i.contractorSum || 0) !== Number(current.contractorSum || 0) ||
        i.ownWorkshop !== current.ownWorkshop)
    )
      throw new HTTPException(409, {
        message:
          "Заказ передавали между цехами. Меняйте цех и затраты в разделе «Цехи и затраты» карточки заказа",
      });
    await tx.dealItem.deleteMany({ where: { dealId: id } });
    return tx.deal.update({
      where: { id },
      data: {
        title,
        clientId: i.clientId,
        sourceId: i.sourceId || null,
        ownerId: i.ownerId || null,
        amount: dealAmount(items, i.discount, i.amount),
        discount: i.discount,
        expectedCloseDate: i.expectedCloseDate ?? null,
        notes: i.notes || null,
        items: { create: items },
        ...orderFields(i, items[0]?.itemName),
        ...(summary.itemName ? summary : {}),
      },
      include: dealInclude,
    });
  });
  if (await isFeatureOn("delivery"))
    await syncDeliveryQueue(id).catch((err) =>
      log("error", {
        event: "deliverySyncFailed",
        dealId: id,
        err: String(err),
      }),
    );
  await syncPayment(id, i.paid, i.paymentType);
  const withPayment = await prisma.deal.findUnique({
    where: { id },
    include: dealInclude,
  });
  return c.json(serialize(withPayment ?? updated));
});

// Перемещение по воронке (kanban / карточка). Финальный этап ставит closedAt.
deals.patch("/:id/stage", zValidator("json", dealStageUpdate), async (c) => {
  const id = c.req.param("id");
  const { stageId, lostReason } = c.req.valid("json");
  const stage = await prisma.stage.findUnique({ where: { id: stageId } });
  if (!stage) return c.json({ error: "Этап не найден" }, 404);

  const previous = await prisma.deal.findUnique({ where: { id } });
  if (!previous) return c.json({ error: "Сделка не найдена" }, 404);
  if (needsSource(stage.kind, previous.sourceId))
    return c.json(
      { error: "Перед успехом или отказом заполните источник клиента" },
      409,
    );
  if (previous.stageId === stage.id) {
    if (
      stage.kind === "LOST" &&
      lostReason !== undefined &&
      (lostReason || null) !== previous.lostReason
    ) {
      return c.json(
        serialize(
          await prisma.deal.update({
            where: { id, stageId: stage.id },
            data: { lostReason: lostReason || null },
            include: dealInclude,
          }),
        ),
      );
    }
    return c.json(
      serialize(
        await prisma.deal.findUnique({ where: { id }, include: dealInclude }),
      ),
    );
  }
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Deal" WHERE "id" = ${id} FOR UPDATE`;
    const current = await tx.deal.findUniqueOrThrow({ where: { id } });
    if (needsSource(stage.kind, current.sourceId)) throw sourceConflict();
    if (current.stageId === stage.id)
      return {
        deal: await tx.deal.findUniqueOrThrow({
          where: { id },
          include: dealInclude,
        }),
        changed: false,
      };
    const moved = await tx.deal.update({
      where: { id },
      data: {
        stageEnteredAt: new Date(),
        stageId: stage.id,
        pipelineId: stage.pipelineId, // перенос в другую воронку — вместе с этапом
        closedAt: stage.kind === "OPEN" ? null : new Date(),
        ...(await acceptedPatch(id, stage)),
        lostReason: stage.kind === "LOST" ? lostReason || null : null,
      },
      include: dealInclude,
    });

    await recordCareStage(tx, moved.id, stage.id, moved.stageEnteredAt);
    return { deal: moved, changed: true };
  });
  if (result.changed) await onDealStage(id, stage, c.get("user").name);

  return c.json(serialize(result.deal));
});

async function onDealStage(
  id: string,
  stage: { id: string; name: string; kind: string; revenueStart: boolean },
  author: string,
) {
  // Программа лояльности: выдали заказ — начисляем кэшбэк, вернули в работу —
  // сторнируем. Операция идемпотентна (одна EARN на сделку).
  //
  // Сбой лояльности не должен отменять перенос карточки: этап уже сохранён,
  // и 500-й ответ показал бы менеджеру «не удалось», хотя сделка переехала.
  // Поэтому — молча логируем, как и автоматика после выдачи ниже.
  try {
    if (stage.kind === "WON") await awardForDeal(prisma, id);
    else await revokeForDeal(prisma, id);
  } catch (err) {
    log("error", {
      event: "loyaltyOnStageFailed",
      dealId: id,
      err: String(err),
    });
  }

  // Автоматика после выдачи: отзыв и контрольный звонок. Тоже идемпотентна —
  // повторный перевод в «Выдан» задачи не задваивает.
  if (stage.kind === "WON") await scheduleAfterSale(id);
  try {
    await scheduleCareDeal(id);
  } catch (err) {
    log("error", { event: "careScheduleFailed", dealId: id, err: String(err) });
  }

  // ─── Доработка 7 ───
  // Каждый вызов сам проверяет свой флаг и при выключенном модуле ничего не
  // делает. Обёрнуты в try как лояльность выше и по той же причине: этап уже
  // сохранён, и падение побочной автоматики не должно превращаться в «не
  // удалось перенести карточку».
  try {
    // Клиенту: «заказ принят» на приёмке, «заказ готов» на выдаче
    await notifyStageChanged(id, {
      id: stage.id,
      name: stage.name,
      revenueStart: stage.revenueStart,
      kind: stage.kind,
    });
    // Списание расходников по нормам — один раз на заказ, при выдаче
    if (stage.kind === "WON") {
      await writeOffForDeal(id, author);
      await sendOrderCard(id);
    }
  } catch (err) {
    log("error", {
      event: "dorabotka7OnStageFailed",
      dealId: id,
      err: String(err),
    });
  }
}

// Массовая смена этапа
deals.post("/bulk-stage", zValidator("json", bulkStageInput), async (c) => {
  const { ids, stageId } = c.req.valid("json");
  const stage = await prisma.stage.findUnique({ where: { id: stageId } });
  if (!stage) return c.json({ error: "Этап не найден" }, 404);
  const accepted = await acceptedFor(stage);
  const changed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Deal" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
    const selected = await tx.deal.findMany({ where: { id: { in: ids } } });
    if (selected.some((d) => needsSource(stage.kind, d.sourceId)))
      throw sourceConflict();
    const changed = selected
      .filter((d) => d.stageId !== stage.id)
      .map((d) => d.id);
    const enteredAt = new Date();
    await tx.deal.updateMany({
      where: { id: { in: changed } },
      data: {
        stageEnteredAt: enteredAt,
        stageId: stage.id,
        pipelineId: stage.pipelineId,
        closedAt: stage.kind === "OPEN" ? null : enteredAt,
        ...(stage.kind !== "LOST" ? { lostReason: null } : {}),
      },
    });
    if (accepted.acceptedAt)
      await tx.deal.updateMany({
        where: { id: { in: changed }, acceptedAt: null },
        data: accepted,
      });
    for (const id of changed)
      await recordCareStage(tx, id, stage.id, enteredAt);
    return changed;
  });
  for (const id of changed) await onDealStage(id, stage, c.get("user").name);
  return c.json({ updated: changed.length });
});

// ─────────────── Публичная ссылка на заказ (клиенту) ───────────────
// Страницу отдаёт publicOrder.ts; здесь ссылка только выдаётся и отзывается.

/**
 * Выдать ссылку. Идемпотентно: если ссылка уже есть, отдаём ту же — иначе
 * разосланная клиенту ссылка «протухала» бы при каждом нажатии кнопки.
 */
deals.post("/:id/public-link", async (c) => {
  const id = c.req.param("id");
  const deal = await prisma.deal.findUnique({
    where: { id },
    select: { publicToken: true, publicViewCount: true, publicViewedAt: true },
  });
  if (!deal) return c.json({ error: "Сделка не найдена" }, 404);
  if (deal.publicToken) return c.json(serialize(deal));

  const updated = await prisma.deal.update({
    where: { id },
    data: { publicToken: newPortalToken() },
    select: { publicToken: true, publicViewCount: true, publicViewedAt: true },
  });
  return c.json(serialize(updated), 201);
});

/**
 * Отозвать ссылку: страница перестаёт открываться. Счётчик открытий не
 * обнуляем — он остаётся историей того, дошла ли ссылка до клиента.
 */
deals.delete("/:id/public-link", async (c) => {
  await prisma.deal.update({
    where: { id: c.req.param("id") },
    data: { publicToken: null },
  });
  return c.json({ ok: true });
});

// ─────────────────── Оплаты ───────────────────

deals.post("/:id/payments", zValidator("json", paymentInput), async (c) => {
  const dealId = c.req.param("id");
  const i = c.req.valid("json");
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { id: true },
  });
  if (!deal) return c.json({ error: "Сделка не найдена" }, 404);
  const payment = await prisma.payment.create({
    data: {
      dealId,
      amount: i.amount,
      method: i.method,
      note: i.note || null,
    },
  });

  // Доработка 7: чек по 54-ФЗ. Функция сама проверяет флаг модуля и настройку
  // «пробивать автоматически», а свои ошибки гасит в лог — недоступный
  // оператор фискальных данных не должен мешать принять деньги от клиента.
  await autoReceiptForPayment(payment.id);

  return c.json(serialize(payment), 201);
});

deals.delete(
  "/:id/payments/:paymentId",
  requireRole("ADMIN", "DIRECTOR"),
  async (c) => {
    await prisma.payment.delete({ where: { id: c.req.param("paymentId") } });
    return c.body(null, 204);
  },
);

// ─────────────────── Вложения сделки ───────────────────

deals.get("/:id/conversations", async (c) => {
  const deal = await prisma.deal.findUnique({
    where: { id: c.req.param("id") },
    select: { clientId: true },
  });
  if (!deal) return c.json({ error: "Заказ не найден" }, 404);
  return c.json(
    await prisma.conversation.findMany({
      where: { clientId: deal.clientId },
      select: { id: true, channel: true },
      orderBy: { updatedAt: "desc" },
    }),
  );
});

deals.patch(
  "/:id/payment-qr",
  zValidator("json", z.object({ value: z.string().trim().max(2000) })),
  async (c) => {
    const deal = await prisma.deal.update({
      where: { id: c.req.param("id") },
      data: { paymentQrPayload: c.req.valid("json").value || null },
      select: { id: true, paymentQrPayload: true },
    });
    return c.json(deal);
  },
);

deals.post("/:id/telegram-card", async (c) => {
  try {
    return c.json(await sendOrderCard(c.req.param("id"), true));
  } catch {
    return c.json(
      {
        error:
          "Карточка не отправлена полностью. Проверьте доступ бота к группе и повторите отправку.",
      },
      502,
    );
  }
});

deals.post("/:id/attachments", async (c) => {
  const dealId = c.req.param("id");
  const exists = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { id: true },
  });
  if (!exists) return c.json({ error: "Сделка не найдена" }, 404);

  const body = await c.req.parseBody();
  const file = body["file"];
  const kind = typeof body["kind"] === "string" ? body["kind"] : null;
  // Изделие, к которому относится фото — свободная подпись из позиций заказа
  const itemLabel =
    typeof body["itemLabel"] === "string"
      ? body["itemLabel"].trim().slice(0, 200)
      : "";
  if (!(file instanceof File)) return c.json({ error: "Файл не передан" }, 400);
  if (file.size > MAX_FILE_SIZE)
    return c.json({ error: "Файл больше 100 МБ" }, 400);

  const dir = join(UPLOAD_DIR, dealId);
  await mkdir(dir, { recursive: true });
  const safeName =
    file.name.replace(/[^\p{L}\p{N}.\-_ ]/gu, "_").slice(0, 150) || "file";
  const stored = `${randomUUID()}-${safeName}`;
  await Bun.write(join(dir, stored), file);

  const att = await prisma.dealAttachment.create({
    data: {
      dealId,
      name: file.name.slice(0, 200),
      path: join(dealId, stored),
      mime: file.type || "application/octet-stream",
      size: file.size,
      kind: kind || null,
      itemLabel: itemLabel || null,
    },
  });
  return c.json(serialize(att), 201);
});

// Смена метки вложения: тип фото (до/после) и привязка к изделию
deals.patch(
  "/attachments/:attId",
  zValidator("json", attachmentPatch),
  async (c) => {
    const patch = c.req.valid("json");
    const att = await prisma.dealAttachment.findUnique({
      where: { id: c.req.param("attId") },
    });
    if (!att) return c.json({ error: "Файл не найден" }, 404);
    const kind = patch.kind !== undefined ? patch.kind : att.kind;
    if (
      patch.publicVisible &&
      (!kind ||
        !["BEFORE", "AFTER"].includes(kind) ||
        !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(
          att.mime,
        ))
    )
      return c.json(
        { error: "Клиенту можно показать только растровое фото до или после" },
        400,
      );
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Deal" WHERE "id" = ${att.dealId} FOR UPDATE`;
      if (patch.publicVisible)
        await tx.dealAttachment.updateMany({
          where: { dealId: att.dealId, kind, id: { not: att.id } },
          data: { publicVisible: false },
        });
      return tx.dealAttachment.update({
        where: { id: c.req.param("attId") },
        data: {
          ...(patch.kind !== undefined
            ? { kind: patch.kind || null, publicVisible: false }
            : {}),
          ...(patch.publicVisible !== undefined
            ? { publicVisible: patch.publicVisible }
            : {}),
          ...(patch.itemLabel !== undefined
            ? { itemLabel: patch.itemLabel?.trim() || null }
            : {}),
        },
      });
    });
    return c.json(serialize(updated));
  },
);

deals.get("/attachments/:attId", async (c) => {
  const att = await prisma.dealAttachment.findUnique({
    where: { id: c.req.param("attId") },
  });
  if (!att) return c.json({ error: "Файл не найден" }, 404);
  const f = Bun.file(join(UPLOAD_DIR, att.path));
  if (!(await f.exists()))
    return c.json({ error: "Файл отсутствует на диске" }, 404);
  return fileResponse(f, {
    mime: att.mime,
    name: att.name,
    forceDownload: c.req.query("download") === "1",
  });
});

// ── Фото заказа в рабочую группу Telegram ──
// Мастеру в цеху удобнее смотреть фото в общем чате, чем заходить в CRM.
// Куда слать — ID группы из настроек компании (или TELEGRAM_GROUP_CHAT_ID),
// бот должен быть добавлен в эту группу.
deals.post(
  "/:id/telegram",
  zValidator("json", telegramSendInput),
  async (c) => {
    const dealId = c.req.param("id");
    const { kind, attachmentIds } = c.req.valid("json");

    if (!telegramConfigured())
      return c.json({ error: "Telegram-бот не настроен на сервере" }, 409);

    const company = await readCompany();
    const chatId =
      company.telegramGroupChatId?.trim() ||
      process.env.TELEGRAM_GROUP_CHAT_ID ||
      "";
    if (!chatId)
      return c.json(
        {
          error:
            "Не указана группа Telegram — заполните её в «Настройки → Компания»",
        },
        409,
      );

    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: {
        id: true,
        number: true,
        itemName: true,
        client: { select: { name: true } },
        attachments: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!deal) return c.json({ error: "Сделка не найдена" }, 404);

    const picked = deal.attachments.filter((a) => {
      if (attachmentIds?.length) return attachmentIds.includes(a.id);
      if (kind) return a.kind === kind;
      return a.kind === "BEFORE" || a.kind === "AFTER";
    });
    if (picked.length === 0)
      return c.json({ error: "Нечего отправлять: фото не найдены" }, 409);

    // Файлы читаем с диска; пропавшие на диске молча пропускаем
    const files = [];
    for (const a of picked) {
      const f = Bun.file(join(UPLOAD_DIR, a.path));
      if (!(await f.exists())) continue;
      files.push({
        blob: new Blob([await f.arrayBuffer()], { type: a.mime }),
        name: a.name,
        isImage: a.mime.startsWith("image/"),
      });
    }
    if (files.length === 0)
      return c.json({ error: "Файлы отсутствуют на диске" }, 409);

    const label =
      kind === "BEFORE"
        ? "фото «до»"
        : kind === "AFTER"
          ? "фото «после»"
          : "фото";
    const caption = [
      `Заказ № ${deal.number} — ${label}`,
      deal.client?.name,
      deal.itemName,
    ]
      .filter(Boolean)
      .join(" · ");

    try {
      const sent = await sendTelegramFiles(chatId, files, caption, true);
      return c.json({ sent });
    } catch (err) {
      // Ошибку Telegram показываем менеджеру как есть: чаще всего это
      // «бот не в группе» или неверный ID чата — и то и другое чинит человек
      return c.json({ error: `Telegram: ${String(err)}` }, 502);
    }
  },
);

deals.delete("/attachments/:attId", async (c) => {
  const att = await prisma.dealAttachment.findUnique({
    where: { id: c.req.param("attId") },
  });
  if (!att) return c.body(null, 204);
  await prisma.dealAttachment.delete({ where: { id: att.id } });
  await unlink(join(UPLOAD_DIR, att.path)).catch(() => {});
  return c.body(null, 204);
});

deals.delete("/:id", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  await prisma.deal.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
