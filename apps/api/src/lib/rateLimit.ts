/**
 * Ин-мемори защита логина от перебора пароля (brute-force).
 *
 * Считаем ТОЛЬКО неудачные попытки на ключ (по умолчанию — IP клиента).
 * После MAX_FAILS неудач за окно WINDOW_MS ключ блокируется до конца окна.
 * Успешный вход сбрасывает счётчик — легитимных пользователей это не блокирует,
 * даже если они пару раз ошиблись паролем. Заблокированную учётку (верный пароль,
 * но active=false) неудачей не считаем — это не перебор.
 *
 * Хватает для одиночного инстанса (прод — одна VM). При горизонтальном
 * масштабировании счётчик нужно вынести в общий стор (Redis).
 */

/** Окно подсчёта неудачных попыток. */
export const WINDOW_MS = 15 * 60_000; // 15 минут
/** Сколько неудач за окно приводит к блокировке ключа. */
export const MAX_FAILS = 10;

interface Attempt {
  fails: number;
  resetAt: number; // момент, когда окно и счётчик сбрасываются
}

const attempts = new Map<string, Attempt>();

/**
 * IP клиента за обратным прокси (nginx). Порядок доверия важен для анти-брутфорса:
 *  1. X-Real-IP — nginx ставит его в $remote_addr и ПЕРЕЗАПИСЫВАЕТ присланный
 *     клиентом заголовок, подделать нельзя. Это основной источник.
 *  2. Иначе — ПОСЛЕДНИЙ адрес X-Forwarded-For: его дописывает наш прокси
 *     ($proxy_add_x_forwarded_for добавляет реальный IP в конец). ПЕРВЫЙ элемент
 *     прислан клиентом и подделываем — если брать его, злоумышленник новым
 *     заголовком на каждый запрос обходит лимит перебора пароля.
 *  3. Нет заголовков (прямое подключение/тесты) — "unknown".
 */
export function clientIp(
  get: (name: string) => string | undefined | null,
): string {
  const real = get("x-real-ip")?.trim();
  if (real) return real;
  const xff = get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  return "unknown";
}

/**
 * Сколько миллисекунд ключ ещё заблокирован (0 — не заблокирован).
 * Заодно чистит просроченную запись.
 */
export function loginLockRetryMs(key: string): number {
  const e = attempts.get(key);
  if (!e) return 0;
  if (Date.now() > e.resetAt) {
    attempts.delete(key);
    return 0;
  }
  return e.fails >= MAX_FAILS ? e.resetAt - Date.now() : 0;
}

/** Фиксирует неудачную попытку входа для ключа. */
export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const e = attempts.get(key);
  if (!e || now > e.resetAt) {
    attempts.set(key, { fails: 1, resetAt: now + WINDOW_MS });
  } else {
    e.fails += 1;
  }
  // Лёгкая уборка, чтобы карта не росла бесконечно при распределённом переборе.
  if (attempts.size > 5000) sweep(now);
}

/** Сбрасывает счётчик для ключа (вызывается при успешном входе). */
export function clearLoginAttempts(key: string): void {
  attempts.delete(key);
}

/** Удаляет просроченные записи. */
function sweep(now: number): void {
  for (const [k, v] of attempts) {
    if (now > v.resetAt) attempts.delete(k);
  }
}

/** Только для тестов: полностью очистить состояние. */
export function _resetLoginAttempts(): void {
  attempts.clear();
}

// ───────────────── Общий счётчик обращений (публичные роуты) ─────────────────
// Логин защищаем по неудачам (выше), а открытые миру роуты — по факту
// обращения: у заявки с сайта и вопроса со страницы заказа «неудачи» нет,
// перебирать там нечего, зато можно завалить менеджера потоком.

interface Hits {
  count: number;
  resetAt: number;
}

const hits = new Map<string, Hits>();

/**
 * Разрешено ли ещё одно обращение по ключу.
 * @param key     что считаем (например, `lead:<ip>`)
 * @param max     сколько обращений допустимо за окно
 * @param windowMs длина окна в миллисекундах
 */
export function allowHit(
  key: string,
  max: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  const cur = hits.get(key);
  if (!cur || now > cur.resetAt) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    // Лёгкая уборка, чтобы карта не росла бесконечно при распределённом потоке.
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (now > v.resetAt) hits.delete(k);
    }
    return true;
  }
  cur.count += 1;
  return cur.count <= max;
}

/** Только для тестов: полностью очистить счётчики обращений. */
export function _resetHits(): void {
  hits.clear();
}
