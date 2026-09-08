/**
 * Правила автоуведомлений клиенту (доработка 7, п. 1) — чистая логика.
 *
 * Здесь нет prisma: только «какой канал выбрать», «что подставить в текст» и
 * «пора ли отправлять». Так решения проверяются юнит-тестами без Docker, а
 * работа с базой живёт рядом в `notify.ts` — как для лояльности и цеха.
 */
import {
  type ChannelType,
  type NotifyEventCode,
  type NotifySettings,
  formatPhone,
  inQuietHours,
  notifyTemplateFor,
  renderTemplate,
} from "@crmbase/shared";

/** Куда отправлять: канал «Диалогов» либо SMS. */
export interface NotifyTarget {
  /** Канал сообщения. SMS проходит как OTHER — своего значения в enum нет */
  channel: ChannelType;
  /** Идентификатор чата в канале или телефон для SMS */
  target: string;
  /** Отдельный признак: это SMS, а не «прочий» канал */
  sms: boolean;
}

/** Диалог клиента в том виде, в каком его выбирает notify.ts. */
export interface ConversationRef {
  channel: ChannelType;
  externalId: string;
  lastMessageAt: Date;
}

/**
 * Выбор канала: первый из настроенного порядка, в котором клиент уже писал.
 *
 * Логика «отвечаем туда, откуда обратились» — базовое ожидание клиента: он не
 * должен гадать, где искать ответ. Если ни в одном канале переписки нет,
 * остаётся SMS — но только когда модуль SMS включён и телефон известен.
 *
 * Каналы без исходящих (заявка с сайта, событие телефонии) отбрасываем:
 * отвечать в них некуда.
 */
export function pickChannel(params: {
  conversations: ConversationRef[];
  order: string[];
  phone?: string | null;
  smsEnabled: boolean;
}): NotifyTarget | null {
  const { conversations, order, phone, smsEnabled } = params;

  /** Каналы, в которые нельзя ответить, даже если диалог существует. */
  const NO_REPLY: ChannelType[] = ["WEB", "CALL", "OTHER"];
  const usable = conversations.filter((c) => !NO_REPLY.includes(c.channel));

  for (const name of order) {
    if (name === "SMS") {
      if (smsEnabled && phone)
        return { channel: "OTHER", target: phone, sms: true };
      continue;
    }
    // Из нескольких диалогов одного канала берём самый свежий
    const hits = usable
      .filter((c) => c.channel === name)
      .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime());
    if (hits[0]) {
      return {
        channel: hits[0].channel,
        target: hits[0].externalId,
        sms: false,
      };
    }
  }

  // Порядок исчерпан: последний шанс — SMS, если он вообще разрешён
  if (smsEnabled && phone)
    return { channel: "OTHER", target: phone, sms: true };
  return null;
}

/** Данные заказа, из которых собирается текст сообщения. */
export interface NotifyDealView {
  number: number;
  amount: number;
  paid: number;
  itemName?: string | null;
  readyAt?: Date | null;
  publicToken?: string | null;
}

/** Данные компании для подписи и ссылок. */
export interface NotifyCompanyView {
  name: string;
  phone: string;
  reviewLink: string;
  /** Публичный адрес CRM — из него собирается ссылка на страницу заказа */
  publicUrl: string;
}

/** Дата словами: «12 сентября». Год добавляем, только если он не текущий. */
function humanDate(d: Date, now = new Date()): string {
  const MONTHS = [
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
  ];
  const day = d.getUTCDate();
  const month = MONTHS[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  return year === now.getUTCFullYear()
    ? `${day} ${month}`
    : `${day} ${month} ${year}`;
}

/** Сумма для клиента: без копеек, если они нулевые. */
function money(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
}

/**
 * Подстановки шаблона. Пустые значения дают пустую строку — renderTemplate
 * схлопнет лишние пробелы, и клиент не увидит дыр в тексте.
 */
export function notifyVars(params: {
  clientName: string;
  deal: NotifyDealView;
  company: NotifyCompanyView;
  now?: Date;
}): Record<string, string> {
  const { clientName, deal, company, now = new Date() } = params;
  const due = Math.max(0, Math.round((deal.amount - deal.paid) * 100) / 100);

  return {
    // Обращаемся по первому слову имени: «Виктор Петрович» → «Виктор»
    имя: clientName.trim().split(/\s+/)[0] ?? "",
    номер: String(deal.number),
    изделие: deal.itemName?.trim() || "изделие",
    сумма: money(deal.amount),
    остаток: money(due),
    готовность: deal.readyAt ? humanDate(deal.readyAt, now) : "",
    ссылка:
      deal.publicToken && company.publicUrl
        ? `${company.publicUrl.replace(/\/+$/, "")}/o/${deal.publicToken}`
        : "",
    компания: company.name,
    телефон: company.phone ? formatPhone(company.phone) : "",
    отзыв: company.reviewLink,
  };
}

/** Итог сборки сообщения: текст либо причина, по которой отправлять нечего. */
export type NotifyText =
  | { ok: true; text: string }
  | { ok: false; reason: string };

/**
 * Текст уведомления по событию. Отдельно проверяем, что после подстановок
 * что-то осталось: шаблон из одних переменных при пустых данных схлопнется в
 * пустую строку, и отправлять её клиенту нельзя.
 */
export function buildNotifyText(
  event: NotifyEventCode,
  settings: NotifySettings,
  vars: Record<string, string>,
): NotifyText {
  const tpl = notifyTemplateFor(event, settings);
  if (!tpl.enabled)
    return { ok: false, reason: "Событие выключено в настройках" };

  const text = renderTemplate(tpl.text, vars);
  if (text.length < 5)
    return { ok: false, reason: "Пустой текст после подстановки" };
  return { ok: true, text };
}

/**
 * Можно ли писать клиенту прямо сейчас. В тихие часы сообщение не теряется:
 * вызывающий код откладывает его до утра (см. notify.ts).
 */
export function canSendNow(now: Date, settings: NotifySettings): boolean {
  if (!settings.enabled) return false;
  // Час считаем в бизнес-таймзоне, а не в UTC: «не беспокоить» — про клиента
  const hour = businessHour(now);
  return !inQuietHours(hour, settings.quietFrom, settings.quietTo);
}

/** Смещение бизнес-таймзоны из окружения, в минутах. */
function offsetMinutes(): number {
  const raw = process.env.BUSINESS_UTC_OFFSET ?? "+03:00";
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(raw.trim());
  if (!m) return 180;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

/** Час суток в часовом поясе бизнеса (МСК по умолчанию). */
export function businessHour(now: Date): number {
  const shifted = new Date(now.getTime() + offsetMinutes() * 60_000);
  return shifted.getUTCHours();
}

/**
 * Пора ли напомнить о невыкупленном заказе: он готов, лежит дольше срока и
 * ещё не выдан. Момент готовности — дата из карточки, иначе переход на этап
 * выдачи (его передаёт notify.ts как `readySince`).
 */
export function needsPickupReminder(params: {
  readySince?: Date | null;
  days: number;
  now?: Date;
}): boolean {
  const { readySince, days, now = new Date() } = params;
  if (!readySince) return false;
  const age = now.getTime() - readySince.getTime();
  return age >= days * 86_400_000;
}
