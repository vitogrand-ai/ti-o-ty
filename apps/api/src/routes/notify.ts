/**
 * Автоуведомления клиенту: настройки, журнал и ручная отправка
 * (доработка 7, п. 1).
 *
 * Журнал — не украшение: клиент звонит и говорит «мне ничего не приходило»,
 * и менеджер должен видеть, ушло ли сообщение, в какой канал и что именно в
 * нём было написано. Поэтому пишем и отправленные, и пропущенные, и упавшие.
 */
import {
  NOTIFY_EVENT_CODES,
  type NotifyEventCode,
  SETTING_KEYS,
  notifySettings,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import {
  requireAuth,
  requireManager,
  requireRole,
  requireStaff,
} from "../auth";
import { prisma } from "../db";
import { requireFeature } from "../lib/features";
import { getNotifySettings, notifyDeal } from "../lib/notify";
import { parsePeriodDate } from "../lib/dates";
import { serialize } from "../lib/serialize";

export const notify = new Hono();

notify.use("*", requireAuth, requireFeature("notify"));

/** Настройки: тексты шаблонов, тихие часы, порядок каналов. */
notify.get("/settings", requireManager, async (c) =>
  c.json(await getNotifySettings()),
);

/**
 * Запись настроек. Уровень доступа тот же, что у остальных настроек: правит
 * руководство, а не любой менеджер — от текста шаблона зависит, что получит
 * каждый клиент.
 */
notify.put("/settings", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  const parsed = notifySettings.safeParse(
    await c.req.json().catch(() => undefined),
  );
  if (!parsed.success) {
    return c.json(
      { error: "Ошибка валидации", issues: parsed.error.issues },
      400,
    );
  }
  const saved = await prisma.setting.upsert({
    where: { key: SETTING_KEYS.notify },
    create: { key: SETTING_KEYS.notify, value: parsed.data },
    update: { value: parsed.data },
  });
  return c.json(saved.value);
});

/** Журнал отправок с фильтрами по заказу, событию, состоянию и периоду. */
notify.get("/", requireStaff, async (c) => {
  const dealId = c.req.query("dealId");
  const event = c.req.query("event");
  const status = c.req.query("status");
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  const limit = Math.min(Number(c.req.query("limit") ?? 100) || 100, 500);

  const rows = await prisma.notifyLog.findMany({
    where: {
      ...(dealId ? { dealId } : {}),
      ...(event ? { event } : {}),
      ...(status ? { status: status as never } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      deal: { select: { id: true, number: true, title: true } },
      client: { select: { id: true, name: true } },
    },
  });
  return c.json(serialize(rows));
});

/** Сколько сообщений не дошло — для плашки «есть проблемы с уведомлениями». */
notify.get("/stats", requireManager, async (c) => {
  const [failed, pending, sent] = await Promise.all([
    prisma.notifyLog.count({ where: { status: "FAILED" } }),
    prisma.notifyLog.count({ where: { status: "PENDING" } }),
    prisma.notifyLog.count({
      where: {
        status: "SENT",
        sentAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
      },
    }),
  ]);
  return c.json({ failed, pending, sentLast30Days: sent });
});

const sendInput = z.object({
  event: z.enum(NOTIFY_EVENT_CODES as [NotifyEventCode, ...NotifyEventCode[]]),
});

/**
 * Ручная отправка из карточки заказа.
 *
 * Обходит и галочку события, и тихие часы: раз менеджер нажал кнопку сам, он
 * знает, что делает, — например, клиент только что попросил прислать ссылку.
 * В журнале такая отправка помечается флагом `manual`, чтобы не путать её с
 * автоматикой при разборе.
 */
notify.post(
  "/deals/:id/send",
  requireStaff,
  zValidator("json", sendInput),
  async (c) => {
    const dealId = c.req.param("id");
    const { event } = c.req.valid("json");

    const exists = await prisma.deal.findUnique({
      where: { id: dealId },
      select: { id: true },
    });
    if (!exists) return c.json({ error: "Заказ не найден" }, 404);

    const res = await notifyDeal({
      dealId,
      event,
      manual: true,
      author: c.get("user").name,
    });

    if (res.status === "SENT") return c.json(res);
    // Не ошибка сервера: клиента могло быть просто некуда уведомить.
    // Отдаём 409 с причиной — менеджеру нужно понять, что делать дальше.
    return c.json({ ...res, error: "reason" in res ? res.reason : "" }, 409);
  },
);

/** Удаление записи журнала — только для чистки мусора после отладки. */
notify.delete("/:id", requireRole("ADMIN"), async (c) => {
  await prisma.notifyLog.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
