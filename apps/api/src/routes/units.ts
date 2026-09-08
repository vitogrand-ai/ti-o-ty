/**
 * Штрих-коды и этикетки изделий (доработка 7, п. 4).
 *
 * Зачем это химчистке: в цехе одновременно лежат десятки пар, и перепутанная
 * вещь — самая дорогая ошибка сервиса. Наклейка с кодом привязывает вещь к
 * заказу, а сканер на приёмке и на выдаче отвечает на вопрос «чьё это» за
 * секунду вместо перебора карточек.
 *
 * Сканирование открыто и мастерам (requireWorkshop): им код нужен ровно для
 * того, чтобы найти заказ, — поэтому наружу уходит узкий набор полей без
 * денег и клиентской базы, как в разделе «Цех».
 */
import { Hono } from "hono";
import { requireAuth, requireStaff, requireWorkshop } from "../auth";
import { prisma } from "../db";
import { requireFeature } from "../lib/features";
import { serialize } from "../lib/serialize";
import { findByBarcode, syncUnits } from "../lib/units";

export const units = new Hono();

units.use("*", requireAuth, requireFeature("barcodes"));

/**
 * Изделия заказа для печати наклеек.
 *
 * Синхронизация выполняется на чтение, а не по кнопке: приёмщик открывает
 * печать сразу после правки состава заказа, и список обязан быть актуальным
 * без лишнего действия с его стороны.
 */
units.get("/deals/:id", requireStaff, async (c) => {
  const dealId = c.req.param("id");

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true,
      number: true,
      title: true,
      readyAt: true,
      client: { select: { name: true, phone: true } },
    },
  });
  if (!deal) return c.json({ error: "Заказ не найден" }, 404);

  const rows = await syncUnits(dealId);
  return c.json(serialize({ deal, units: rows }));
});

/**
 * Поиск заказа по коду с наклейки. Ответ одинаков и для офиса, и для цеха:
 * номер заказа, этап, изделие. Ни сумм, ни телефонов здесь нет намеренно —
 * сканером пользуется в том числе мастер.
 */
units.get("/scan/:code", requireWorkshop, async (c) => {
  const hit = await findByBarcode(c.req.param("code"));
  if (!hit) return c.json({ error: "Заказ по этому коду не найден" }, 404);
  return c.json(serialize(hit));
});

export default units;
