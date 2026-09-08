/**
 * Окупаемость рекламы: какой расход считается маркетинговым и как из расходов
 * и показателей периода получаются сводные метрики — расходы на рекламу,
 * ROMI, стоимость лида (CPL) и стоимость клиента (CAC).
 * Чистая логика без БД — покрывается юнит-тестами; выборка данных живёт
 * в routes/analytics.ts (/marketing).
 */
import { round2 } from "@crmbase/shared";

/** Статьи, которые читаются как рекламные (регистронезависимо, по подстроке) */
const MARKETING_KEYWORDS = [
  "реклам",
  "маркет",
  "таргет",
  "продвиж",
  "блогер",
  "ads",
  "seo",
];

export interface ExpenseLike {
  category: string;
  amount: number;
  sourceId: string | null;
}

/**
 * Маркетинговым считаем расход, привязанный к источнику привлечения, ИЛИ
 * с «рекламной» статьёй (последнее — для трат без привязки к каналу).
 */
export function isMarketingExpense(e: ExpenseLike): boolean {
  if (e.sourceId) return true;
  const cat = e.category.toLowerCase();
  return MARKETING_KEYWORDS.some((k) => cat.includes(k));
}

export interface MarketingTotals {
  /** Все маркетинговые расходы периода */
  adSpend: number;
  /** Сколько из них привязано к источникам (для ROMI по каналам) */
  attributedSpend: number;
  /** Выручка / реклама (раз); null — расходов нет */
  romi: number | null;
  /** Стоимость лида = реклама / заявки; null — нет расходов или заявок */
  cpl: number | null;
  /** Стоимость клиента = реклама / новые клиенты периода */
  cac: number | null;
}

/**
 * Сводные (blended) метрики окупаемости: числитель — все маркетинговые
 * расходы, знаменатели — заявки/новые клиенты периода по всем каналам.
 * Новый клиент честнее заказа: повторный заказ денег на привлечение не стоил.
 */
export function marketingTotals(
  expenses: ExpenseLike[],
  t: { revenue: number; leads: number; newClients: number },
): MarketingTotals {
  let adSpend = 0;
  let attributedSpend = 0;
  for (const e of expenses) {
    if (!isMarketingExpense(e)) continue;
    adSpend += e.amount;
    if (e.sourceId) attributedSpend += e.amount;
  }
  adSpend = round2(adSpend);
  attributedSpend = round2(attributedSpend);
  return {
    adSpend,
    attributedSpend,
    romi: adSpend > 0 ? Math.round((t.revenue / adSpend) * 100) / 100 : null,
    cpl: adSpend > 0 && t.leads > 0 ? Math.round(adSpend / t.leads) : null,
    cac:
      adSpend > 0 && t.newClients > 0
        ? Math.round(adSpend / t.newClients)
        : null,
  };
}
