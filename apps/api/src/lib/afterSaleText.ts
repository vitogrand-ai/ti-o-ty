/**
 * Тексты и заголовки автоматики «после выдачи заказа».
 *
 * Вынесено из `afterSale.ts` отдельным модулем по тому же принципу, что и
 * остальные правила: формулировки чистые и проверяются unit-тестами без
 * Docker, а работа с базой вокруг них — интеграционным прогоном.
 *
 * Заголовки задач важны не только на вид: по ним же ищется дубль, поэтому
 * менять формат нужно осознанно (старые задачи перестанут совпадать, и
 * повторный перевод заказа в «Выдан» заведёт вторую).
 */

/** Через сколько дней после выдачи звонить клиенту (гарантия — 14 дней). */
export const CONTROL_CALL_DAYS = 7;

/** Автор автоматических заметок в ленте общения. */
export const AUTO_AUTHOR = "Автоматика";

export function reviewTaskTitle(dealNumber: number, client: string): string {
  return `Попросить отзыв — заказ №${dealNumber} · ${client}`;
}

export function callTaskTitle(dealNumber: number, client: string): string {
  return `Контрольный звонок — заказ №${dealNumber} · ${client}`;
}

/**
 * Готовый текст просьбы об отзыве.
 *
 * Номер заказа в тексте не для красоты: по нему отзыв сверяется с реальной
 * работой. Ссылку берём из карточки компании — она правится в настройках, без
 * выката; если её ещё не задали, строка со ссылкой просто не печатается.
 */
export function reviewRequestText(
  dealNumber: number,
  clientName: string,
  itemName: string | null | undefined,
  reviewLink: string,
  companyName: string,
): string {
  const who = clientName.trim() ? `, ${clientName.trim()}` : "";
  const what = itemName?.trim() ? ` (${itemName.trim()})` : "";
  const brand = companyName.trim() || "Ти-О-Ту";
  const link = reviewLink.trim();
  return [
    `Здравствуйте${who}! Спасибо, что доверили нам свою вещь${what} 🤝`,
    `Заказ № ${dealNumber} выдан — надеемся, результат порадовал.`,
    "",
    "Будем признательны за отзыв: он помогает другим решиться и очень нас поддерживает.",
    ...(link ? [link] : []),
    "",
    `Если что-то не так — напишите нам первыми: у «${brand}» гарантия качества 14 дней.`,
  ].join("\n");
}
