/**
 * Курьерская логистика (доработка 7, модуль 7): маршрут курьера на день —
 * вывоз изделия от клиента или доставка готового заказа.
 *
 * Границы доступа определяет роль, а не общий guard на весь роут: офис
 * (ADMIN/DIRECTOR/MANAGER/EMPLOYEE) работает со всеми рейсами и деньгами
 * доставки, курьеру (роль COURIER) открыт только его собственный маршрут —
 * без сумм заказа, оплат, скидок и клиентской базы (см. ROLE_ACCESS.delivery
 * и ROLE_DESCRIPTIONS.COURIER в packages/shared). Поэтому здесь нет единого
 * requireStaff/requireManager поверх всего роута — только requireFeature,
 * а роль проверяется в каждом эндпоинте отдельно.
 */
import {
  DELIVERY_KINDS,
  DELIVERY_STATUSES,
  DELIVERY_STATUS_LABELS,
  DELIVERY_TRANSITIONS,
  type DeliveryKind,
  type DeliveryStatus,
  canChangeDeliveryStatus,
  deliveryInput,
  deliveryReorderInput,
  deliveryStatusInput,
  isCourier,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import type { Prisma } from "@prisma/client";
import { Hono } from "hono";
import { syncDeliveryQueue } from "../lib/revision9";
import {
  requireAuth,
  requireManager,
  requireRole,
  requireStaff,
} from "../auth";
import { prisma } from "../db";
import { BUSINESS_UTC_OFFSET, parsePeriodDate } from "../lib/dates";
import { requireFeature } from "../lib/features";
import { serialize } from "../lib/serialize";

export const delivery = new Hono();

delivery.use("*", requireAuth, requireFeature("delivery"));

/** Кто вообще видит раздел «Доставка» — офис плюс сам курьер (ROLE_ACCESS.delivery). */
const requireDeliveryAccess = requireRole(
  "ADMIN",
  "DIRECTOR",
  "MANAGER",
  "EMPLOYEE",
  "COURIER",
);

/**
 * Набор полей для курьера — граница приватности раздела. Курьеру нужно
 * ровно то, что требуется физически доставить вещь: номер заказа, изделие,
 * адрес, контактный телефон, время и статус рейса. Суммы заказа, оплаты,
 * скидки, email клиента и историю обращений сюда не включаем принципиально —
 * даже по ошибке фронта такие данные курьеру не должны прийти по сети.
 */
const courierDeliverySelect = {
  id: true,
  kind: true,
  status: true,
  address: true,
  contact: true,
  plannedAt: true,
  doneAt: true,
  position: true,
  note: true,
  failReason: true,
  deal: {
    select: {
      id: true,
      number: true,
      title: true,
      itemName: true,
      itemBrand: true,
      itemColor: true,
    },
  },
} as const;

/** Офису открыт весь рейс: кто назначен, стоимость доставки, данные клиента. */
const officeDeliverySelect = {
  id: true,
  dealId: true,
  kind: true,
  status: true,
  courierId: true,
  courier: { select: { id: true, name: true } },
  address: true,
  contact: true,
  plannedAt: true,
  doneAt: true,
  cost: true,
  position: true,
  note: true,
  failReason: true,
  createdAt: true,
  updatedAt: true,
  deal: {
    select: {
      id: true,
      number: true,
      title: true,
      itemName: true,
      amount: true,
      client: { select: { id: true, name: true, phone: true } },
    },
  },
} as const;

/** Диапазон дня в бизнес-таймзоне: от 00:00 до 23:59:59.999 указанной даты. */
function dayRange(date: string): { gte: Date; lte: Date } | undefined {
  const from = parsePeriodDate(date);
  const to = parsePeriodDate(`${date}T23:59:59.999`);
  return from && to ? { gte: from, lte: to } : undefined;
}

/**
 * Сегодняшняя дата (ГГГГ-ММ-ДД) в бизнес-таймзоне. Нужна для «моего
 * маршрута» без ?date: поздним вечером по UTC серверная полночь уже другой
 * день, а курьеру важен его сегодняшний, местный.
 */
function todayBusiness(): string {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(BUSINESS_UTC_OFFSET.trim());
  const offsetMin = m
    ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
    : 180;
  const shifted = new Date(Date.now() + offsetMin * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Рейсы с фильтрами. Курьеру courierId из query подменяем на его id из
 * токена — иначе достаточно подставить в адресную строку id коллеги, чтобы
 * увидеть чужой маршрут.
 */
delivery.get("/", requireDeliveryAccess, async (c) => {
  if (c.get("user").role !== "COURIER") await syncDeliveryQueue();
  const user = c.get("user");
  const courier = isCourier(user.role);
  const date = c.req.query("date");
  const statusParam = c.req.query("status");
  const kindParam = c.req.query("kind");
  const dealId = c.req.query("dealId");
  const courierIdParam = c.req.query("courierId");
  const month = c.req.query("month");
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    return c.json({ error: "Проверьте месяц" }, 400);
  const monthStart = month ? parsePeriodDate(month + "-01") : null;
  const nextMonth = month
    ? parsePeriodDate(
        new Date(
          Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1),
        )
          .toISOString()
          .slice(0, 10),
      )
    : null;
  const range = date
    ? dayRange(date)
    : monthStart && nextMonth
      ? { gte: monthStart, lt: nextMonth }
      : undefined;

  const where: Prisma.DeliveryWhereInput = {
    ...(range
      ? courier || month
        ? { plannedAt: range }
        : {
            OR: [
              { plannedAt: range },
              { plannedAt: null, status: "NEW" as const },
            ],
          }
      : {}),
    ...(statusParam &&
    (DELIVERY_STATUSES as readonly string[]).includes(statusParam)
      ? { status: statusParam as DeliveryStatus }
      : {}),
    ...(kindParam && (DELIVERY_KINDS as readonly string[]).includes(kindParam)
      ? { kind: kindParam as DeliveryKind }
      : {}),
    dealId: dealId || undefined,
    courierId: courier ? user.sub : courierIdParam || undefined,
  };

  const rows = await prisma.delivery.findMany({
    where,
    // На маршрут конкретного дня — порядок остановок (position), иначе —
    // сперва свежее спланированное.
    orderBy: date
      ? [{ position: "asc" }]
      : [{ plannedAt: "desc" }, { createdAt: "desc" }],
    select: courier ? courierDeliverySelect : officeDeliverySelect,
    take: 500,
  });
  return c.json(serialize(rows));
});

/** Маршрут текущего пользователя на дату — основной экран курьера. */
delivery.get("/my", requireDeliveryAccess, async (c) => {
  const user = c.get("user");
  const courier = isCourier(user.role);
  const date = c.req.query("date")?.trim() || todayBusiness();
  const range = dayRange(date);

  const rows = await prisma.delivery.findMany({
    where: {
      courierId: user.sub,
      ...(range ? { plannedAt: range } : {}),
    },
    orderBy: [{ position: "asc" }],
    select: courier ? courierDeliverySelect : officeDeliverySelect,
    take: 200,
  });
  return c.json({ date, deliveries: serialize(rows) });
});

/** Список курьеров для назначения на рейс. Телефона в User нет — только должность. */
delivery.get("/couriers", requireStaff, async (c) => {
  const rows = await prisma.user.findMany({
    where: { role: "COURIER", active: true },
    select: { id: true, name: true, position: true },
    orderBy: { name: "asc" },
  });
  return c.json(serialize(rows));
});

/** Сводка за период для управленческого экрана: план/факт по курьерам. */
delivery.get("/summary", requireManager, async (c) => {
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  const where: Prisma.DeliveryWhereInput =
    from || to
      ? {
          plannedAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {};

  const rows = await prisma.delivery.findMany({
    where,
    select: {
      status: true,
      cost: true,
      courierId: true,
      courier: { select: { id: true, name: true } },
    },
  });

  const total = rows.length;
  const done = rows.filter((r) => r.status === "DONE").length;
  const failed = rows.filter((r) => r.status === "FAILED").length;
  // Долю успешных считаем от рейсов с исходом (done+failed) — те, что ещё
  // в работе (NEW/ASSIGNED/EN_ROUTE), про качество работы курьера пока
  // ничего не говорят.
  const finished = done + failed;
  const successRate =
    finished > 0 ? Math.round((done / finished) * 1000) / 10 : null;
  const costSum =
    Math.round(rows.reduce((acc, r) => acc + Number(r.cost ?? 0), 0) * 100) /
    100;

  const byCourier = new Map<
    string,
    {
      courierId: string;
      name: string;
      total: number;
      done: number;
      failed: number;
    }
  >();
  for (const r of rows) {
    if (!r.courierId) continue;
    const entry = byCourier.get(r.courierId) ?? {
      courierId: r.courierId,
      name: r.courier?.name ?? "—",
      total: 0,
      done: 0,
      failed: 0,
    };
    entry.total += 1;
    if (r.status === "DONE") entry.done += 1;
    if (r.status === "FAILED") entry.failed += 1;
    byCourier.set(r.courierId, entry);
  }

  return c.json({
    total,
    done,
    failed,
    successRate,
    costSum,
    byCourier: [...byCourier.values()],
  });
});

delivery.post(
  "/",
  requireManager,
  zValidator("json", deliveryInput),
  async (c) => {
    const i = c.req.valid("json");

    const deal = await prisma.deal.findUnique({
      where: { id: i.dealId },
      select: {
        id: true,
        deliveryAddress: true,
        client: { select: { phone: true } },
      },
    });
    if (!deal) return c.json({ error: "Заказ не найден" }, 404);

    // У клиента в этой CRM нет отдельного поля «адрес» (модель Client его не
    // хранит) — подтянуть можно только контактный телефон. Адрес рейса
    // вводится вручную при создании.
    const contact = i.contact || deal.client.phone || null;
    // Курьера назначили сразу при создании — рейс не должен повиснуть в «без
    // курьера» (NEW), поэтому статус сразу становится «назначен».
    const status = i.courierId ? "ASSIGNED" : "NEW";

    const created = await prisma.delivery.create({
      data: {
        dealId: i.dealId,
        kind: i.kind,
        courierId: i.courierId || null,
        status,
        address: i.address || deal.deliveryAddress || null,
        contact,
        plannedAt: i.plannedAt ? new Date(i.plannedAt) : null,
        cost: i.cost ?? null,
        note: i.note || null,
      },
      select: officeDeliverySelect,
    });
    return c.json(serialize(created), 201);
  },
);

delivery.put(
  "/:id",
  requireManager,
  zValidator("json", deliveryInput),
  async (c) => {
    const id = c.req.param("id");
    const i = c.req.valid("json");

    const existing = await prisma.delivery.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!existing) return c.json({ error: "Рейс не найден" }, 404);

    const deal = await prisma.deal.findUnique({
      where: { id: i.dealId },
      select: { id: true, client: { select: { phone: true } } },
    });
    if (!deal) return c.json({ error: "Заказ не найден" }, 404);

    const contact = i.contact || deal.client.phone || null;
    // Тот же переход, что и при создании: рейсу без курьера назначили курьера —
    // статус сам уходит из NEW в ASSIGNED. Остальные статусы этой формой не
    // трогаем — за это отвечает PATCH /:id/status.
    const status =
      existing.status === "NEW" && i.courierId ? "ASSIGNED" : existing.status;

    const updated = await prisma.delivery.update({
      where: { id },
      data: {
        autoKey: null, // Ручные уточнения рейса имеют приоритет над шаблоном заказа.
        dealId: i.dealId,
        kind: i.kind,
        courierId: i.courierId || null,
        status,
        address: i.address || null,
        contact,
        plannedAt: i.plannedAt ? new Date(i.plannedAt) : null,
        cost: i.cost ?? null,
        note: i.note || null,
      },
      select: officeDeliverySelect,
    });
    return c.json(serialize(updated));
  },
);

/**
 * Смена статуса рейса. Доступна и курьеру — это его основное действие в
 * приложении, — но только по своему рейсу: иначе курьер мог бы закрыть
 * (или сорвать) чужую доставку.
 */
delivery.patch(
  "/:id/status",
  requireDeliveryAccess,
  zValidator("json", deliveryStatusInput),
  async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const i = c.req.valid("json");

    const existing = await prisma.delivery.findUnique({
      where: { id },
      select: { status: true, courierId: true },
    });
    if (!existing) return c.json({ error: "Рейс не найден" }, 404);

    if (isCourier(user.role) && existing.courierId !== user.sub) {
      return c.json({ error: "Это не ваш рейс" }, 403);
    }

    if (!canChangeDeliveryStatus(existing.status, i.status)) {
      const allowed = DELIVERY_TRANSITIONS[existing.status]
        .map((s) => DELIVERY_STATUS_LABELS[s])
        .join(", ");
      return c.json(
        {
          error: allowed
            ? `Из статуса «${DELIVERY_STATUS_LABELS[existing.status]}» можно перейти только в: ${allowed}`
            : `Статус «${DELIVERY_STATUS_LABELS[existing.status]}» финальный — менять больше некуда`,
        },
        409,
      );
    }

    const updated = await prisma.delivery.update({
      where: { id },
      data: {
        status: i.status,
        // Дошли до «выполнен» — фиксируем момент выполнения.
        doneAt: i.status === "DONE" ? new Date() : undefined,
        // Причина срыва актуальна только для FAILED — при возврате в работу
        // старую формулировку не оставляем висеть на рейсе.
        failReason: i.status === "FAILED" ? i.failReason || null : null,
      },
      select: isCourier(user.role)
        ? courierDeliverySelect
        : officeDeliverySelect,
    });
    return c.json(serialize(updated));
  },
);

delivery.post(
  "/reorder",
  requireManager,
  zValidator("json", deliveryReorderInput),
  async (c) => {
    const { ids } = c.req.valid("json");
    // Одна транзакция — иначе параллельная перестановка маршрута двумя
    // менеджерами могла бы оставить дублирующиеся позиции.
    await prisma.$transaction(
      ids.map((id, index) =>
        prisma.delivery.update({ where: { id }, data: { position: index } }),
      ),
    );
    return c.body(null, 204);
  },
);

delivery.delete("/:id", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  await prisma.delivery.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
