/**
 * Telegram для бизнеса — чистые правила без сети и БД (порт из VIVA RENT).
 *
 * Владелец подключает бота к рабочему аккаунту (Настройки Telegram →
 * Telegram для бизнеса → Чат-боты), и личные переписки аккаунта приходят боту
 * апдейтами `business_message`. В них пишут обе стороны: и клиент, и сам
 * владелец со своего телефона.
 */

interface BusinessMessageLike {
  from?: { id?: number };
  chat?: { id?: number; type?: string };
}

/**
 * Направление business-сообщения.
 *
 * В личном чате id чата равен id собеседника-клиента. Поэтому если автор
 * сообщения — не сам чат, писал владелец со своего телефона (OUT). Так
 * направление не зависит от запроса getBusinessConnection, который с прода
 * может не пройти. ownerId — дополнительная проверка, когда он известен.
 */
export function businessDirection(
  bm: BusinessMessageLike | null | undefined,
  ownerId: number | null,
): "IN" | "OUT" {
  const fromId = bm?.from?.id;
  const chat = bm?.chat;
  if (ownerId && fromId === ownerId) return "OUT";
  if (fromId && chat?.type === "private" && chat.id !== fromId) return "OUT";
  return "IN";
}

/** Отказ «чат недоступен через это бизнес-подключение» — id сменился. */
export function isBusinessPeerInvalid(err: unknown): boolean {
  return String(err).includes("BUSINESS_PEER_INVALID");
}
