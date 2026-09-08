/**
 * Зарплата и мотивация мастеров (доработка 7, модуль 6): прогон начислений по
 * закрытым заказам, сводка по сотрудникам и операции над начислениями
 * (выплата/отмена). Формулы — в `@crmbase/shared` (`payrollBase`,
 * `accrualFor`, `pickPayrollRule`), здесь только то, что требует базы.
 *
 * Ошибки — обычные `Error` с текстом на русском, а не коды: роут сам решает,
 * в какой HTTP-статус их превратить (см. `fail()` в routes/payroll.ts, тот же
 * приём, что и в lib/fiscal.ts).
 */
import {
  type PayrollKind,
  type Role,
  accrualFor,
  payrollBase,
  pickPayrollRule,
  round2,
} from "@crmbase/shared";
import type { PayrollEntry, PayrollStatus } from "@prisma/client";
import { prisma } from "../db";
import { parsePeriodDate } from "./dates";
import { isFeatureOn } from "./features";

/**
 * Границы месяца «ГГГГ-ММ» в бизнес-таймзоне: `[начало месяца, начало
 * следующего)`. Полуоткрытый интервал — так граница 23:59:59 последнего дня
 * не теряет заказы, закрытые в последнюю секунду месяца.
 */
function monthRange(period: string): { gte: Date; lt: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;

  const gte = parsePeriodDate(`${m[1]}-${m[2]}-01`);
  const lt = parsePeriodDate(
    `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`,
  );
  if (!gte || !lt) return null;
  return { gte, lt };
}

/**
 * Сколько изделий заказа считать для ставки PER_ITEM — сумма количеств всех
 * позиций, округлённая вверх до целого. Округляем вверх, а не до ближайшего:
 * мастер уже потратил время на неполную единицу (например, 1.5 пары обуви
 * из-за списанного брака), и платить меньше целого за это не должны.
 * Пустой заказ (без позиций) изделий не даёт — 0, платить не за что.
 */
export function itemCountOf(items: { quantity: number }[]): number {
  if (items.length === 0) return 0;
  const sum = items.reduce((acc, i) => acc + i.quantity, 0);
  return Math.max(1, Math.ceil(sum));
}

export interface AccrueResult {
  /** Сколько начислений создано в этом прогоне */
  created: number;
  /** Сколько заказов/окладов уже были начислены раньше (P2002, не задвоили) */
  skipped: number;
  /** created + skipped — сколько всего заказов/окладов подошло под расчёт */
  total: number;
}

/** Создаёт запись начисления; дубль по уникальному ключу — не ошибка, а «уже было». */
async function createEntry(data: {
  userId: string;
  dealId: string | null;
  period: string;
  kind: PayrollKind;
  amount: number;
  base?: number;
  author?: string | null;
}): Promise<"created" | "skipped"> {
  try {
    await prisma.payrollEntry.create({
      data: {
        userId: data.userId,
        dealId: data.dealId,
        period: data.period,
        kind: data.kind,
        amount: data.amount,
        base: data.base,
        author: data.author ?? null,
      },
    });
    return "created";
  } catch (err) {
    // Уникальный индекс (userId, period, kind, dealId) — повторный прогон
    // за тот же месяц не должен начислить ещё раз, это штатная ситуация.
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return "skipped";
    }
    throw err;
  }
}

/**
 * Прогон начислений за месяц. Берёт заказы, закрытые успехом (этап WON) в
 * границах месяца, с назначенным мастером, и по правилу мастера (личное
 * перекрывает правило роли) начисляет процент от работ или ставку за
 * изделие. Оклады начисляются отдельно — по одному разу на сотрудника,
 * без привязки к заказу.
 *
 * Идемпотентен: повторный прогон за уже посчитанный период не создаёт вторых
 * начислений — их отлавливает уникальный индекс в БД (см. `createEntry`).
 */
export async function accrueForPeriod(
  period: string,
  author?: string | null,
): Promise<AccrueResult> {
  // Модуль ещё не согласован с заказчиком — расчёт не должен запускаться
  // втихую, даже если его вызвали напрямую (например, из будущей крон-джобы).
  if (!(await isFeatureOn("payroll"))) {
    throw new Error("Модуль «Зарплата и мотивация» выключен в настройках");
  }

  const range = monthRange(period);
  if (!range) throw new Error("Период должен быть в формате ГГГГ-ММ");

  const [deals, rawRules, staff] = await Promise.all([
    prisma.deal.findMany({
      where: {
        stage: { kind: "WON" },
        closedAt: { gte: range.gte, lt: range.lt },
        masterId: { not: null },
      },
      select: {
        id: true,
        amount: true,
        contractorSum: true,
        ownWorkshop: true,
        master: { select: { id: true, role: true, active: true } },
        items: { select: { quantity: true } },
      },
    }),
    prisma.payrollRule.findMany({ where: { active: true } }),
    prisma.user.findMany({
      where: { active: true },
      select: { id: true, role: true },
    }),
  ]);

  // Decimal -> number один раз на весь прогон: pickPayrollRule/accrualFor —
  // чистые функции с числами, им незачем знать про Prisma.Decimal.
  const rules = rawRules.map((r) => ({ ...r, value: Number(r.value) }));

  let created = 0;
  let skipped = 0;

  for (const deal of deals) {
    // Мастера могли уволить (active: false) уже после закрытия заказа —
    // за прошлую работу платим, только если правило ещё можно подобрать.
    if (!deal.master?.active) continue;

    const rule = pickPayrollRule(rules, deal.master);
    // Оклад и премия к конкретному заказу не привязаны — их считаем отдельно.
    if (!rule || rule.kind === "SALARY" || rule.kind === "BONUS") continue;

    const base = payrollBase({
      amount: Number(deal.amount),
      contractorSum: deal.contractorSum ? Number(deal.contractorSum) : null,
      ownWorkshop: deal.ownWorkshop,
    });
    const itemCount = itemCountOf(
      deal.items.map((i) => ({ quantity: Number(i.quantity) })),
    );
    const amount = accrualFor(rule, { base, itemCount });
    if (amount === 0) continue; // нечего начислять — пустая запись никому не нужна

    const outcome = await createEntry({
      userId: deal.master.id,
      dealId: deal.id,
      period,
      kind: rule.kind,
      amount,
      base,
      author,
    });
    if (outcome === "created") created++;
    else skipped++;
  }

  for (const user of staff) {
    const rule = pickPayrollRule(rules, user);
    if (rule?.kind !== "SALARY") continue;

    const amount = accrualFor(rule, { base: 0, itemCount: 0 });
    if (amount === 0) continue;

    const outcome = await createEntry({
      userId: user.id,
      dealId: null,
      period,
      kind: "SALARY",
      amount,
      author,
    });
    if (outcome === "created") created++;
    else skipped++;
  }

  return { created, skipped, total: created + skipped };
}

export interface PayrollSummaryRow {
  userId: string;
  name: string;
  role: Role;
  /** Начислено за период (без отменённых записей) */
  accrued: number;
  /** Из начисленного — уже выплачено */
  paid: number;
  /** Остаток к выплате: accrued - paid */
  due: number;
  /** Число заказов, по которым были начисления (оклады/премии без заказа не считаются) */
  dealsCount: number;
  byKind: Record<PayrollKind, number>;
}

export interface PayrollSummary {
  period: string;
  rows: PayrollSummaryRow[];
  total: { accrued: number; paid: number; due: number; dealsCount: number };
}

const EMPTY_BY_KIND: Record<PayrollKind, number> = {
  PERCENT_WORK: 0,
  PER_ITEM: 0,
  SALARY: 0,
  BONUS: 0,
};

/**
 * Сводка по сотрудникам за период: начислено/выплачено/к выплате, число
 * заказов и разбивка по видам начисления, плюс итог по всем. Отменённые
 * записи (CANCELED) в сумму не входят — это и есть смысл отмены.
 */
export async function payrollSummary(period: string): Promise<PayrollSummary> {
  const entries = await prisma.payrollEntry.findMany({
    where: { period, status: { not: "CANCELED" } },
    select: {
      userId: true,
      dealId: true,
      kind: true,
      amount: true,
      status: true,
      user: { select: { name: true, role: true } },
    },
  });

  const byUser = new Map<
    string,
    Omit<PayrollSummaryRow, "due"> & { deals: Set<string> }
  >();

  for (const e of entries) {
    const amount = Number(e.amount);
    let row = byUser.get(e.userId);
    if (!row) {
      row = {
        userId: e.userId,
        name: e.user.name,
        role: e.user.role,
        accrued: 0,
        paid: 0,
        dealsCount: 0,
        byKind: { ...EMPTY_BY_KIND },
        deals: new Set(),
      };
      byUser.set(e.userId, row);
    }
    row.accrued = round2(row.accrued + amount);
    if (e.status === "PAID") row.paid = round2(row.paid + amount);
    row.byKind[e.kind] = round2(row.byKind[e.kind] + amount);
    if (e.dealId) row.deals.add(e.dealId);
  }

  const rows: PayrollSummaryRow[] = [...byUser.values()]
    .map(({ deals, ...rest }) => ({
      ...rest,
      dealsCount: deals.size,
      due: round2(rest.accrued - rest.paid),
    }))
    .sort((a, b) => b.accrued - a.accrued);

  const total = rows.reduce(
    (acc, r) => ({
      accrued: round2(acc.accrued + r.accrued),
      paid: round2(acc.paid + r.paid),
      due: round2(acc.due + r.due),
      dealsCount: acc.dealsCount + r.dealsCount,
    }),
    { accrued: 0, paid: 0, due: 0, dealsCount: 0 },
  );

  return { period, rows, total };
}

/**
 * Отмечает начисления выплаченными (проставляет `paidAt`). Все `ids` должны
 * существовать и быть в статусе ACCRUED — если хоть одно уже выплачено или
 * отменено, не трогаем ни одной записи: частичная выплата из пачки без
 * объяснения, какая именно строка не прошла, только запутает бухгалтера.
 */
export async function markPaid(
  ids: string[],
  author?: string | null,
): Promise<PayrollEntry[]> {
  if (ids.length === 0) return [];

  const entries = await prisma.payrollEntry.findMany({
    where: { id: { in: ids } },
  });
  if (entries.length !== ids.length) {
    throw new Error("Начисление не найдено");
  }
  const alreadyPaid = entries.find((e) => e.status === "PAID");
  if (alreadyPaid) throw new Error("Начисление уже выплачено");
  const canceled = entries.find((e) => e.status === "CANCELED");
  if (canceled) {
    throw new Error("Начисление отменено — выплата невозможна");
  }

  const mark = author ? `Выплату отметил: ${author}` : null;
  const paidAt = new Date();

  return prisma.$transaction(
    entries.map((e) =>
      prisma.payrollEntry.update({
        where: { id: e.id },
        data: {
          status: "PAID",
          paidAt,
          note: mark ? appendNote(e.note, mark) : e.note,
        },
      }),
    ),
  );
}

/**
 * Отменяет начисление (статус CANCELED). Выплаченное отменить нельзя —
 * деньги уже ушли мастеру, откатывать статус задним числом означало бы
 * молча разойтись с фактической выплатой.
 */
export async function cancelEntry(
  id: string,
  author?: string | null,
): Promise<PayrollEntry> {
  const entry = await prisma.payrollEntry.findUnique({ where: { id } });
  if (!entry) throw new Error("Начисление не найдено");
  if (entry.status === "PAID") {
    throw new Error("Начисление уже выплачено — отмена невозможна");
  }
  if (entry.status === "CANCELED") {
    throw new Error("Начисление уже отменено");
  }

  const mark = author ? `Отменил: ${author}` : null;
  return prisma.payrollEntry.update({
    where: { id },
    data: {
      status: "CANCELED",
      note: mark ? appendNote(entry.note, mark) : entry.note,
    },
  });
}

/** Дописывает служебную пометку в примечание, не затирая то, что уже было. */
function appendNote(existing: string | null, addition: string): string {
  return existing ? `${existing} · ${addition}` : addition;
}

// Экспорт статуса — нужен роуту только для валидации query-параметра фильтра.
export type { PayrollStatus };
