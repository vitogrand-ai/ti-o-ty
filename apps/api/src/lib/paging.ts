/**
 * Разбор limit/offset из query-параметров с безопасными границами.
 * Без параметров возвращает верхнюю границу (max) — список ограничен всегда,
 * чтобы избежать неограниченных выборок, но не «прячет» данные при малом объёме.
 */
export function parsePaging(
  query: (k: string) => string | undefined,
  max = 1000,
): { take: number; skip: number } {
  const limit = Number(query("limit"));
  const offset = Number(query("offset"));
  return {
    take:
      Number.isFinite(limit) && limit > 0
        ? Math.min(Math.floor(limit), max)
        : max,
    skip: Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0,
  };
}
