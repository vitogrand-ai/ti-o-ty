/**
 * Центр уведомлений (колокольчик): что требует внимания прямо сейчас —
 * просроченные/сегодняшние готовности заказов, задачи с наступившим сроком,
 * долги по выданным заказам, непрочитанные диалоги.
 * Один лёгкий запрос — фронт опрашивает раз в минуту.
 */
import { Hono } from "hono";
import { requireAuth, requireStaff } from "../auth";
import { prisma } from "../db";

export const notifications = new Hono();

notifications.use("*", requireAuth, requireStaff);

notifications.get("/", async (c) => {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86400000 - 1);

  const [readyDeals, dueTasks, wonDeals, unreadAgg] = await Promise.all([
    // Открытые заказы, у которых готовность сегодня или уже прошла
    prisma.deal.findMany({
      where: { stage: { kind: "OPEN" }, readyAt: { lte: dayEnd } },
      orderBy: { readyAt: "asc" },
      take: 50,
      select: {
        id: true,
        number: true,
        title: true,
        itemName: true,
        readyAt: true,
        client: { select: { name: true, phone: true } },
        stage: { select: { name: true } },
      },
    }),
    // Задачи с наступившим сроком (просроченные и на сегодня)
    prisma.task.findMany({
      where: { done: false, dueDate: { not: null, lte: dayEnd } },
      orderBy: { dueDate: "asc" },
      take: 50,
      select: {
        id: true,
        title: true,
        dueDate: true,
        client: { select: { name: true } },
        deal: { select: { id: true, number: true } },
      },
    }),
    // Выданные заказы с недоплатой
    prisma.deal.findMany({
      where: { stage: { kind: "WON" }, amount: { gt: 0 } },
      select: {
        id: true,
        number: true,
        title: true,
        amount: true,
        client: { select: { name: true, phone: true } },
        payments: { select: { amount: true } },
      },
    }),
    prisma.conversation.aggregate({
      where: { closed: false },
      _sum: { unread: true },
    }),
  ]);

  const ready = readyDeals.map((d) => ({
    id: d.id,
    number: d.number,
    title: d.title,
    itemName: d.itemName,
    readyAt: d.readyAt,
    stage: d.stage.name,
    client: d.client,
    overdue: !!d.readyAt && d.readyAt < dayStart,
  }));

  const debts = wonDeals
    .map((d) => {
      const paid = d.payments.reduce((acc, p) => acc + p.amount.toNumber(), 0);
      return {
        id: d.id,
        number: d.number,
        title: d.title,
        client: d.client,
        remaining: Math.round((d.amount.toNumber() - paid) * 100) / 100,
      };
    })
    .filter((d) => d.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining)
    .slice(0, 50);

  const now = new Date();
  return c.json({
    readyOverdue: ready.filter((r) => r.overdue),
    readyToday: ready.filter((r) => !r.overdue),
    tasks: dueTasks.map((t) => ({
      ...t,
      overdue: !!t.dueDate && t.dueDate < now,
    })),
    debts,
    unreadDialogs: unreadAgg._sum.unread ?? 0,
  });
});
