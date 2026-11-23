/**
 * Автоматика «после выдачи заказа».
 *
 * Зачем. Отзывы — главный канал привлечения для химчистки, а повторный визит
 * стоит дешевле нового клиента. И то и другое держится на двух действиях,
 * которые в запарке забываются: попросить отзыв в день выдачи и позвонить
 * через неделю, пока идёт гарантия качества (14 дней) — если с вещью что-то не
 * так, лучше узнать об этом от клиента, чем из отзыва.
 *
 * Что делает. Как только заказ попадает в успешный этап:
 *  1. «Попросить отзыв» — задача на сегодня. Ставится, только если менеджер
 *     отметил в заказе «взять отзыв»: решение о том, у кого просить, остаётся
 *     за человеком. Готовый текст с номером заказа и ссылкой ложится заметкой
 *     в ленту общения клиента — останется скопировать его в диалог.
 *  2. «Контрольный звонок» — задача через CONTROL_CALL_DAYS дней. Ставится
 *     всегда: это проверка качества по гарантии, а не маркетинг.
 *
 * Всё идемпотентно: повторный перевод заказа в «Выдан» задачи не дублирует.
 * Ошибки наружу не пробрасываются — автоматика не должна ломать смену этапа.
 * Формулировки и заголовки живут в `afterSaleText.ts` (они же — ключ поиска
 * дублей), здесь только работа с базой.
 */
import { prisma } from "../db";
import {
  AUTO_AUTHOR,
  CONTROL_CALL_DAYS,
  callTaskTitle,
  reviewRequestText,
  reviewTaskTitle,
} from "./afterSaleText";
import { log } from "./log";
import { readCompany } from "./settings";
import { readCareSettings } from "./customerCare";

/** Полдень через N дней от сегодняшнего дня. */
function inDays(days: number): Date {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * Завести задачу, если такой ещё нет. Ищем по паре (сделка, заголовок):
 * заголовок содержит номер заказа и имя клиента, поэтому совпадение — это
 * именно та же задача, а не похожая.
 */
async function ensureTask(input: {
  title: string;
  dealId: string;
  clientId: string;
  assigneeId: string | null;
  dueDate: Date;
}): Promise<boolean> {
  const exists = await prisma.task.findFirst({
    where: { dealId: input.dealId, title: input.title },
    select: { id: true },
  });
  if (exists) return false;
  await prisma.task.create({
    data: {
      title: input.title,
      dealId: input.dealId,
      clientId: input.clientId,
      assigneeId: input.assigneeId,
      dueDate: input.dueDate,
    },
  });
  return true;
}

/**
 * Поставить дела по выданному заказу и положить менеджеру готовый текст отзыва.
 *
 * @returns сколько задач реально создано (0 — всё уже стояло)
 */
export async function scheduleAfterSale(dealId: string): Promise<number> {
  try {
    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: {
        id: true,
        number: true,
        itemName: true,
        askReview: true,
        ownerId: true,
        clientId: true,
        client: { select: { name: true } },
      },
    });
    if (!deal) return 0;

    const client = deal.client?.name ?? "Клиент";
    let created = 0;

    // 1. Отзыв — только если менеджер отметил «взять отзыв» в заказе.
    const care = await readCareSettings();
    if (care.enabled) return 0;
    if (deal.askReview && !care.enabled) {
      const added = await ensureTask({
        title: reviewTaskTitle(deal.number, client),
        dealId: deal.id,
        clientId: deal.clientId,
        assigneeId: deal.ownerId,
        dueDate: inDays(0),
      });
      if (added) {
        created++;
        // Готовый текст — в ленту общения клиента: менеджеру останется
        // скопировать его в диалог, не сочиняя формулировку заново.
        const company = await readCompany();
        await prisma.interaction.create({
          data: {
            clientId: deal.clientId,
            dealId: deal.id,
            type: "NOTE",
            author: AUTO_AUTHOR,
            text: reviewRequestText(
              deal.number,
              client,
              deal.itemName,
              company.reviewLink,
              company.name,
            ),
          },
        });
      }
    }

    // 2. Контрольный звонок — всегда: это проверка качества по гарантии.
    const calls = await ensureTask({
      title: callTaskTitle(deal.number, client),
      dealId: deal.id,
      clientId: deal.clientId,
      assigneeId: deal.ownerId,
      dueDate: inDays(CONTROL_CALL_DAYS),
    });
    if (calls) created++;

    if (created > 0) {
      log("info", { event: "afterSaleScheduled", dealId, created });
    }
    return created;
  } catch (err) {
    // Выдача заказа важнее автоматики: молча логируем и не мешаем работать.
    log("error", { event: "afterSaleFailed", dealId, err: String(err) });
    return 0;
  }
}
