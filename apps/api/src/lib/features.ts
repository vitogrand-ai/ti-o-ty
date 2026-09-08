/**
 * Флаги модулей доработки 7 (Setting['features']).
 *
 * Зачем: доработка не согласована с заказчиком, поэтому весь её код лежит в
 * ветке выключенным. Флаг — это выключатель на уровне данных, а не сборки:
 * прод получает те же файлы, но ни один новый роут не отвечает и ни один
 * пункт меню не появляется, пока владелец не включит модуль руками в
 * «Настройки → Модули».
 *
 * Флаги читаются на каждом запросе к новым роутам, поэтому держим короткий
 * кеш — как для состояния пользователя (lib/userState.ts). Запись настройки
 * сбрасывает кеш, так что включение действует сразу.
 */
import {
  FEATURE_DEFAULTS,
  type FeatureFlags,
  type FeatureKey,
  SETTING_KEYS,
  featureFlags,
} from "@crmbase/shared";
import type { MiddlewareHandler } from "hono";
import { prisma } from "../db";

/** TTL кеша флагов (мс). Секунды задержки допустимы, лишние чтения БД — нет. */
export const FEATURES_TTL_MS = 10_000;

let cache: { t: number; v: FeatureFlags } | null = null;

/**
 * Текущее состояние модулей. Настройки нет или она битая — считаем всё
 * выключенным: неизвестное состояние не должно включать функциональность.
 */
export async function readFeatures(): Promise<FeatureFlags> {
  if (cache && Date.now() - cache.t < FEATURES_TTL_MS) return cache.v;

  const row = await prisma.setting.findUnique({
    where: { key: SETTING_KEYS.features },
    select: { value: true },
  });
  const parsed = featureFlags.safeParse(row?.value ?? {});
  const v = parsed.success ? parsed.data : FEATURE_DEFAULTS;
  cache = { t: Date.now(), v };
  return v;
}

/** Включён ли конкретный модуль. */
export async function isFeatureOn(key: FeatureKey): Promise<boolean> {
  return (await readFeatures())[key];
}

/** Сброс кеша — вызывается роутом настроек сразу после записи флагов. */
export function invalidateFeatures(): void {
  cache = null;
}

/**
 * Guard роутов доработки 7.
 *
 * Выключенный модуль отвечает 404, а не 403: для внешнего наблюдателя раздела
 * просто не существует. 403 сообщал бы, что функция есть, но закрыта, —
 * лишняя информация о ещё не согласованной доработке.
 */
export function requireFeature(key: FeatureKey): MiddlewareHandler {
  return async (c, next) => {
    if (!(await isFeatureOn(key))) {
      return c.json({ error: "Раздел не найден" }, 404);
    }
    await next();
  };
}
