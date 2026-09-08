/**
 * Правила уборки «мёртвых» диалогов — отдельно от БД, чтобы покрыть юнитами.
 *
 * «Мёртвый» диалог: не закрыт, давно без движения и не превратился в успешную
 * сделку. Такие висят непрочитанными и раздувают счётчик «без ответа», хотя
 * отвечать уже некому. Критерий намеренно простой и предсказуемый — менеджер
 * сам выбирает срок. Переписка не удаляется: клиент напишет снова — диалог
 * сам вернётся из архива (см. lib/inbox.ts).
 */

/** Допустимый порог «без движения», дней. */
export const DEAD_DAYS_MIN = 3;
export const DEAD_DAYS_MAX = 365;
export const DEAD_DAYS_DEFAULT = 7;

/** Порог из запроса: нечисло — дефолт, край — обрезаем. */
export function clampDeadDays(raw: unknown): number {
  const n = Number(raw ?? DEAD_DAYS_DEFAULT);
  if (!Number.isFinite(n)) return DEAD_DAYS_DEFAULT;
  return Math.min(Math.max(n, DEAD_DAYS_MIN), DEAD_DAYS_MAX);
}

/**
 * Prisma-фильтр «мёртвых» диалогов.
 *
 * Отложенные не трогаем: «наберите в сентябре» — это договорённость, а не
 * заброшенный диалог. Когда срок отсрочки пройдёт, диалог снова станет
 * кандидатом на уборку.
 */
export function deadConversationWhere(days: number, now: Date = new Date()) {
  const edge = new Date(now.getTime() - days * 86_400_000);
  return {
    closed: false,
    lastMessageAt: { lt: edge },
    leadStatus: { not: "WON" as const },
    OR: [{ snoozeUntil: null }, { snoozeUntil: { lt: now } }],
  };
}
