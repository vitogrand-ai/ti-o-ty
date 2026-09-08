import { format, parseISO } from "date-fns";
import { ru } from "date-fns/locale";

/** Форматирование рублей без копеек: 12 500 ₽ */
export function money(value: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(value ?? 0);
}

/** Краткое число: 12 500 */
export function num(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value ?? 0);
}

export function date(iso: string | Date): string {
  const d = typeof iso === "string" ? parseISO(iso) : iso;
  return format(d, "d MMM yyyy", { locale: ru });
}

export function dateShort(iso: string | Date): string {
  const d = typeof iso === "string" ? parseISO(iso) : iso;
  return format(d, "dd.MM.yy", { locale: ru });
}

export function dateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? parseISO(iso) : iso;
  return format(d, "d MMM, HH:mm", { locale: ru });
}

/** Дата с временем, а полночь — только дата: время не указывали */
export function dateMaybeTime(iso: string | Date): string {
  const d = typeof iso === "string" ? parseISO(iso) : iso;
  return d.getHours() === 0 && d.getMinutes() === 0
    ? format(d, "d MMM", { locale: ru })
    : format(d, "d MMM, HH:mm", { locale: ru });
}

export function monthLabel(ym: string): string {
  // "2026-03" -> "март"
  const d = parseISO(`${ym}-01`);
  return format(d, "LLL", { locale: ru });
}

export function dayLabel(ymd: string): string {
  // "2026-03-08" -> "8 мар"
  return format(parseISO(ymd), "d MMM", { locale: ru });
}

/** Статус оплаты сделки по сумме и оплаченному */
export function paymentStatus(
  total: number,
  paid: number,
): { label: string; tone: "paid" | "partial" | "unpaid" } {
  if (total <= 0) return { label: "—", tone: "paid" };
  if (paid >= total) return { label: "Оплачена", tone: "paid" };
  if (paid > 0) return { label: "Частично", tone: "partial" };
  return { label: "Не оплачена", tone: "unpaid" };
}

// ───────── Сумма прописью (для квитанции-договора) ─────────
const ONES_M = [
  "",
  "один",
  "два",
  "три",
  "четыре",
  "пять",
  "шесть",
  "семь",
  "восемь",
  "девять",
];
const ONES_F = [
  "",
  "одна",
  "две",
  "три",
  "четыре",
  "пять",
  "шесть",
  "семь",
  "восемь",
  "девять",
];
const TEENS = [
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать",
];
const TENS = [
  "",
  "",
  "двадцать",
  "тридцать",
  "сорок",
  "пятьдесят",
  "шестьдесят",
  "семьдесят",
  "восемьдесят",
  "девяносто",
];
const HUNDREDS = [
  "",
  "сто",
  "двести",
  "триста",
  "четыреста",
  "пятьсот",
  "шестьсот",
  "семьсот",
  "восемьсот",
  "девятьсот",
];

function triple(n: number, female: boolean): string {
  const words: string[] = [];
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const o = n % 10;
  if (h) words.push(HUNDREDS[h]);
  if (t > 1) {
    words.push(TENS[t]);
    if (o) words.push((female ? ONES_F : ONES_M)[o]);
  } else if (t === 1) {
    words.push(TEENS[o]);
  } else if (o) {
    words.push((female ? ONES_F : ONES_M)[o]);
  }
  return words.join(" ");
}

function plural(n: number, forms: [string, string, string]): string {
  const m = Math.abs(n) % 100;
  const n1 = m % 10;
  if (m > 10 && m < 20) return forms[2];
  if (n1 > 1 && n1 < 5) return forms[1];
  if (n1 === 1) return forms[0];
  return forms[2];
}

/** «12 500 ₽» → «Двенадцать тысяч пятьсот рублей 00 копеек» */
export function rublesInWords(amount: number): string {
  const rub = Math.floor(amount);
  const kop = Math.round((amount - rub) * 100);
  const millions = Math.floor(rub / 1_000_000);
  const thousands = Math.floor((rub % 1_000_000) / 1000);
  const rest = rub % 1000;

  const parts: string[] = [];
  if (millions)
    parts.push(
      `${triple(millions, false)} ${plural(millions, ["миллион", "миллиона", "миллионов"])}`,
    );
  if (thousands)
    parts.push(
      `${triple(thousands, true)} ${plural(thousands, ["тысяча", "тысячи", "тысяч"])}`,
    );
  if (rest || rub === 0) parts.push(triple(rest, false));

  let s = `${parts.join(" ").trim()} ${plural(rub, ["рубль", "рубля", "рублей"])}`;
  s = s.charAt(0).toUpperCase() + s.slice(1);
  s = s.replace(/\s+/g, " ");
  return `${s} ${String(kop).padStart(2, "0")} ${plural(kop, ["копейка", "копейки", "копеек"])}`;
}

/** Для значения <input type="date"> */
export function toDateInput(iso: string | Date): string {
  const d = typeof iso === "string" ? parseISO(iso) : iso;
  return format(d, "yyyy-MM-dd");
}

/** Для значения <input type="datetime-local"> (локальное время) */
export function toDateTimeInput(iso: string | Date): string {
  const d = typeof iso === "string" ? parseISO(iso) : iso;
  return format(d, "yyyy-MM-dd'T'HH:mm");
}

/**
 * Длительность в минутах человеческим языком: «12 мин», «2 ч 30 мин», «1 д 4 ч».
 * Используется для среднего времени ответа клиенту.
 */
export function fmtMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} мин`;
  const hours = Math.floor(m / 60);
  const restMin = m % 60;
  if (hours < 24) return restMin ? `${hours} ч ${restMin} мин` : `${hours} ч`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `${days} д ${restHours} ч` : `${days} д`;
}
