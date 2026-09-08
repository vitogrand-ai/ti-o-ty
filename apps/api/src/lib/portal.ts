/**
 * Расчёты для публичной страницы заказа (клиент открывает её по ссылке).
 *
 * Здесь только чистые функции — путь заказа по воронке, срок готовности и
 * сводка по оплате. Запросы к БД и вёрстка живут в `routes/publicOrder.ts`,
 * поэтому правила, по которым клиент видит сроки и деньги, проверяются
 * тестами без базы.
 *
 * Принцип разделения данных: наружу уходит то, что человек и так знает про
 * СВОЙ заказ, — что с его вещью, когда забирать и сколько он должен.
 * Себестоимость, сумма подрядчика, ФИО мастера, заметки менеджера и причина
 * отказа сюда не попадают: их просто нет во входных типах.
 */
import { randomBytes } from "node:crypto";
import { type StageKind, dueTotal, paidTotal, round2 } from "@crmbase/shared";

/**
 * Токен публичной ссылки: 32 hex-символа (128 бит).
 * Перебрать нельзя, поэтому пароль внешнему пользователю не нужен.
 */
export function newPortalToken(): string {
  return randomBytes(16).toString("hex");
}

// ─────────────────────────── Путь заказа ───────────────────────────

/** Этап воронки в минимальном виде, которого хватает для шкалы. */
export interface PortalStage {
  id: string;
  name: string;
  kind: StageKind;
  position: number;
}

export interface OrderStep {
  label: string;
  /** Этап уже пройден */
  past: boolean;
  /** Заказ сейчас на этом этапе */
  current: boolean;
}

/**
 * Путь заказа для клиента: рабочие этапы воронки по порядку плюс финал.
 *
 * Названия этапов настраиваются в CRM, поэтому шкалу строим из них же, а не из
 * зашитого списка, — переименовали «Цех» в «Мастерская», и клиент увидит то
 * же, что менеджер. Финальный этап показываем последним шагом; проигранный
 * заказ пути не имеет — там показывать нечего.
 */
export function orderSteps(
  stages: PortalStage[],
  currentStageId: string,
): OrderStep[] {
  const current = stages.find((s) => s.id === currentStageId);
  if (!current) return [];
  // Проигранный заказ: путь не пройден и не будет — шкала только запутает.
  if (current.kind === "LOST") return [];

  const open = stages
    .filter((s) => s.kind === "OPEN")
    .sort((a, b) => a.position - b.position);
  const won = stages.find((s) => s.kind === "WON");

  const chain: PortalStage[] = won ? [...open, won] : open;
  const idx = chain.findIndex((s) => s.id === currentStageId);

  return chain.map((s, i) => ({
    label: s.name,
    // Пока заказ не выдан, «пройденными» считаем только предыдущие этапы:
    // закрашенный будущий шаг клиент прочитает как обещание, которого не было.
    past: idx >= 0 && i < idx,
    current: i === idx,
  }));
}

// ─────────────────────────── Срок готовности ───────────────────────────

/** Начало суток в бизнес-часовом поясе — сравниваем даты без времени. */
function dayStamp(d: Date, tz = "Europe/Moscow"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
}

/**
 * Что написать про готовность заказа.
 *
 * Просроченный срок клиенту не показываем как «просрочено»: он и так придёт
 * с этим вопросом, а формулировка «уточняем» честнее — работа ещё идёт.
 */
export function readyLabel(
  readyAt: Date | null,
  closed: boolean,
  now: Date = new Date(),
): { label: string; overdue: boolean } {
  if (closed) return { label: "Заказ выдан", overdue: false };
  if (!readyAt) return { label: "Срок уточняем", overdue: false };

  const today = dayStamp(now);
  const target = dayStamp(readyAt);
  if (target === today) return { label: "Готовность сегодня", overdue: false };
  if (target < today) return { label: "Срок уточняем", overdue: true };
  return { label: "Плановая готовность", overdue: false };
}

// ─────────────────────────── Оплата ───────────────────────────

export type PaymentState = "unpaid" | "partial" | "paid";

export interface PaymentSummary {
  paid: number;
  due: number;
  state: PaymentState;
  label: string;
}

/**
 * Сводка по оплате заказа. Ноль в сумме — это ещё не «оплачено», а несобранный
 * расчёт: пока менеджер не посчитал работы, клиенту нельзя показывать «всё
 * оплачено».
 */
export function paymentSummary(
  amount: number,
  payments: { amount: number }[],
): PaymentSummary {
  const paid = paidTotal(payments);
  const due = dueTotal(amount, paid);
  if (round2(amount) <= 0) {
    return { paid, due: 0, state: "unpaid", label: "Сумму уточняем" };
  }
  if (due <= 0) return { paid, due: 0, state: "paid", label: "Оплачено" };
  if (paid > 0) {
    return { paid, due, state: "partial", label: "Внесена предоплата" };
  }
  return { paid, due, state: "unpaid", label: "К оплате" };
}
