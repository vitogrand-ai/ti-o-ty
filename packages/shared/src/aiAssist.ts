/**
 * ИИ-помощник и ИИ-дежурный: настройки и правило «сейчас нерабочее время».
 *
 * Перенесено из VIVA RENT CRM (декабрь 2026) в урезанном виде: черновик по
 * кнопке ✨ и ответ клиенту вне рабочих часов. Продажника с инструментами,
 * срочной связи и «скрывать, что это ИИ» здесь нет — их решение за владельцем.
 *
 * Схема живёт отдельным файлом, как `dorabotka7.ts`. Из `./index` берём только
 * типы: модуль вычисляется раньше тела `index.ts` (export * внизу файла), и
 * обращение к его значениям на верхнем уровне упало бы.
 */
import { z } from "zod";

/**
 * Что делает ИИ с входящим вне рабочих часов. Риск ошибки растёт от режима
 * к режиму, поэтому владелец выбирает его явно:
 *  - off   — никто не отвечает, черновик только по кнопке ✨;
 *  - first — ИИ отвечает ОДИН раз на новый диалог и замолкает;
 *  - full  — ИИ отвечает на каждое входящее до лимита, пока не вышел человек.
 */
export const aiDutyMode = z.enum(["off", "first", "full"]);
export type AiDutyMode = z.infer<typeof aiDutyMode>;

export const AI_DUTY_MODE_LABELS: Record<AiDutyMode, string> = {
  off: "Выключен",
  first: "Первый ответ",
  full: "Ведёт переписку",
};

export const AI_DUTY_MODE_HINTS: Record<AiDutyMode, string> = {
  off: "Вне рабочих часов никто не отвечает. Черновик — по кнопке ✨ в диалоге.",
  first:
    "На первое обращение ИИ отвечает сам, дальше молчит до администратора.",
  full: "ИИ ведёт переписку до лимита сообщений или до ответа администратора.",
};

/** Каналы, куда дежурный может писать: у остальных нет отправки. */
export const AI_DUTY_CHANNELS = [
  "WHATSAPP",
  "TELEGRAM",
  "VK",
  "MAX",
  "INSTAGRAM",
  "AVITO",
  "EMAIL",
] as const;

/** Провайдер модели. Яндекс — данные в РФ; OpenRouter — модели сильнее, но за рубежом. */
export const aiProvider = z.enum(["openrouter", "yandex"]);
export type AiProvider = z.infer<typeof aiProvider>;

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  openrouter: "OpenRouter",
  yandex: "Яндекс",
};

/** Часы — в московском времени: мастерская в Петербурге, сервер может жить в UTC. */
export const aiDutySettings = z.object({
  mode: aiDutyMode.default("off"),
  /** Каналы, где дежурство включено */
  channels: z.array(z.enum(AI_DUTY_CHANNELS)).default([]),
  /** Начало рабочего дня (МСК): до него дежурит ИИ. Мастерская — 10:00–20:00 */
  startHour: z.coerce.number().int().min(0).max(23).default(10),
  /** Конец рабочего дня (МСК): после него дежурит ИИ */
  endHour: z.coerce.number().int().min(1).max(24).default(20),
  /** Дежурить все выходные целиком. Мастерская работает ежедневно — выключено */
  weekends: z.boolean().default(false),
  /** Сколько ответов ИИ может дать в одном диалоге за дежурство */
  maxPerDialog: z.coerce.number().int().min(1).max(10).default(3),
  /**
   * Пауза перед ответом, секунды. Клиент часто дописывает мысль двумя-тремя
   * сообщениями подряд, а фото присылает следом за текстом.
   */
  delaySec: z.coerce.number().int().min(15).max(900).default(90),
  /** Приписка к ПЕРВОМУ ответу дежурного в диалоге */
  signature: z
    .string()
    .max(200)
    .default("Утром администратор посмотрит и всё уточнит."),
  /**
   * Условия компании, которые ИИ может называть сам: адрес, часы, доставка,
   * бонусы, гарантия. Всё, чего здесь нет, ИИ не выдумывает.
   */
  knowledge: z.string().max(8000).default(""),
  /** Молчать на тяжёлых темах (жалоба, возврат денег, порча вещи) */
  escalate: z.boolean().default(true),
  /** Через кого писать черновики и ответы; без ключа берётся второй */
  provider: aiProvider.default("openrouter"),
  /** Модель OpenRouter; пусто — модель по умолчанию сервера */
  model: z.string().trim().max(120).default(""),
});
export type AiDutySettings = z.infer<typeof aiDutySettings>;

export const DEFAULT_AI_DUTY: AiDutySettings = aiDutySettings.parse({});

/** Смещение Москвы от UTC: перехода на летнее время нет с 2014 года. */
const MSK_OFFSET_MS = 3 * 60 * 60_000;

/**
 * Сейчас нерабочее время, то есть дежурит ИИ?
 *
 * Считаем арифметикой над смещением пояса, а не через `Intl`: проход дежурного
 * идёт каждую минуту, а `Intl.DateTimeFormat` дорогой (в VIVA RENT он однажды
 * вешал API). Рабочим считается час из [startHour, endHour); смена через
 * полночь (endHour меньше startHour) тоже поддержана.
 */
export function isOffHours(now: Date, cfg: AiDutySettings): boolean {
  const msk = new Date(now.getTime() + MSK_OFFSET_MS);
  const hour = msk.getUTCHours();
  const weekday = msk.getUTCDay();
  if (cfg.weekends && (weekday === 0 || weekday === 6)) return true;
  const { startHour, endHour } = cfg;
  const working =
    startHour < endHour
      ? hour >= startHour && hour < endHour
      : hour >= startHour || hour < endHour;
  return !working;
}
