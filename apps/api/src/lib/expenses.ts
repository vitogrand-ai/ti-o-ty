/**
 * Расходы периода для расчёта прибыли (14.09.2026, по требованию владельца:
 * «прибыль считать все расходы — все статьи расходов»).
 *
 * Расходы в CRM помесячные: у строки не дата, а период «ГГГГ-ММ». Поэтому в
 * прибыль попадают все статьи тех месяцев, которые задевает выбранный
 * интервал. Для фильтра короче месяца (сегодня, неделя) это значит, что
 * вычитается месяц целиком — прибыль за один день считать не из чего, и
 * подпись на плитке честно показывает, какая сумма расходов вычтена.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { BUSINESS_UTC_OFFSET } from "./dates";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Ключ месяца «ГГГГ-ММ» в бизнес-таймзоне. */
export function monthKey(d: Date): string {
  const m = /^([+-])(\d\d):?(\d\d)$/.exec(BUSINESS_UTC_OFFSET);
  const offsetMin = m
    ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
    : 180;
  return new Date(d.getTime() + offsetMin * 60000).toISOString().slice(0, 7);
}

/** Границы периода в месяцах: чем ограничить выборку расходов. */
export function monthRange(p: { gte?: Date; lte?: Date }): {
  gte?: string;
  lte?: string;
} {
  return {
    ...(p.gte ? { gte: monthKey(p.gte) } : {}),
    ...(p.lte ? { lte: monthKey(p.lte) } : {}),
  };
}

/** Сумма всех статей расходов за месяцы периода (пустой период — за всё время). */
export async function expensesTotal(
  db: Tx,
  p: { gte?: Date; lte?: Date },
): Promise<number> {
  const period = monthRange(p);
  const agg = await db.expense.aggregate({
    where: Object.keys(period).length > 0 ? { period } : undefined,
    _sum: { amount: true },
  });
  return agg._sum.amount?.toNumber() ?? 0;
}
