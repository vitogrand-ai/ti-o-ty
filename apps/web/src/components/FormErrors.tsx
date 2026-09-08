import { buildErrorList } from "../lib/form";

/**
 * Общая сводка ошибок под формой.
 * Показывает, что нужно исправить, ещё до прокрутки к конкретным полям:
 * сначала ошибка сервера (если есть), затем список «поле — что не так».
 * Ничего не рендерит, если ошибок нет.
 */
export function FormErrors({
  errors,
  labelFor,
  apiError,
  title = "Проверьте форму перед сохранением:",
}: {
  errors: Record<string, string>;
  /** Переводит ключ поля в понятную подпись для сводки */
  labelFor?: (key: string) => string | undefined;
  /** Ошибка от сервера (показывается отдельной строкой сверху) */
  apiError?: string;
  title?: string;
}) {
  const list = buildErrorList(errors, labelFor);
  if (list.length === 0 && !apiError) return null;

  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
    >
      {apiError && <p className="font-semibold">{apiError}</p>}
      {list.length > 0 && (
        <>
          <p className={apiError ? "mt-2 font-semibold" : "font-semibold"}>
            {title}
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {list.map(({ key, label, message }) => (
              <li key={key}>
                {label && <span className="font-medium">{label}: </span>}
                {message}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Ошибка рядом с конкретным полем. Ничего не рендерит при пустом сообщении. */
export function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="mt-1 text-sm text-rose-600">{msg}</p> : null;
}
