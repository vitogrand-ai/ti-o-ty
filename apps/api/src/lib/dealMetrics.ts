/**
 * Правила агрегации заказов для дашборда — чистая логика без prisma.
 *
 * Вынесено сюда, потому что «сумма заявок» дважды понималась неправильно, и
 * правило должно проверяться тестом, а не глазами по дашборду.
 *
 * Текущее правило владельца (14.09.2026): заявки — это ВСЕ колонки канбана за
 * период, кроме нецелевых («Неквал»). Перенос карточки между рабочими этапами
 * сумму не меняет: заявка была и осталась; уходит она только в «Неквал».
 */

/** Минимум, который нужен для решения «считать эту сделку заявкой». */
export interface DealForMetrics {
  /** Сумма заказа */
  amount: number;
  /**
   * Этап помечен как нецелевой (`Stage.isJunk`) — «Неквал». Такие обращения
   * заявками не считаем: это не спрос, а мусор во входящих.
   */
  isJunkStage: boolean;
}

/** Заявка ли это: всё, что не на нецелевом этапе. */
export function isLead(deal: DealForMetrics): boolean {
  return !deal.isJunkStage;
}

/** Итог по заявкам периода: сумма и количество. */
export function leadsTotal(deals: DealForMetrics[]): {
  amount: number;
  count: number;
} {
  let amount = 0;
  let count = 0;
  for (const d of deals) {
    if (!isLead(d)) continue;
    amount += d.amount;
    count += 1;
  }
  return { amount: Math.round(amount * 100) / 100, count };
}
