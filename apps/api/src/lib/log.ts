/**
 * Структурное логирование (JSON-строки) — grep/парсинг на VM без внешних
 * зависимостей. Ошибки логируются здесь же (onError, process-хендлеры) —
 * это готовые точки, куда позже подключается Sentry/GlitchTip одним вызовом
 * captureException, без переписывания кода.
 */
export type LogLevel = "info" | "warn" | "error";

/** Пишет одну JSON-строку лога. Ошибки — в stderr, остальное — в stdout. */
export function log(level: LogLevel, fields: Record<string, unknown>): void {
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    ...fields,
  });
  if (level === "error") console.error(line);
  else console.log(line);
}

// Идентификатор запроса кладём в контекст, чтобы связать логи одного запроса.
declare module "hono" {
  interface ContextVariableMap {
    reqId: string;
  }
}
