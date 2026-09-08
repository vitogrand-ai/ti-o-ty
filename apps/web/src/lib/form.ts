import type { ZodError } from "zod";

/** Превращает ошибки Zod в плоскую карту "path" -> "сообщение" */
export function zodErrorMap(err: ZodError): Record<string, string> {
  const map: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".");
    if (!map[key]) map[key] = issue.message;
  }
  return map;
}

/** Одна строка сводки ошибок: ключ поля, человекочитаемая подпись и сообщение */
export type ErrorEntry = { key: string; label?: string; message: string };

/**
 * Собирает список ошибок для общей сводки под формой.
 * `labelFor` переводит технический ключ поля в понятную подпись;
 * если подписи нет — показываем только текст ошибки.
 */
export function buildErrorList(
  errors: Record<string, string>,
  labelFor?: (key: string) => string | undefined,
): ErrorEntry[] {
  return Object.keys(errors).map((key) => ({
    key,
    label: labelFor?.(key),
    message: errors[key],
  }));
}
