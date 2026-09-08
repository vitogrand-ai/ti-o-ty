/**
 * Аутентификация входящих вебхуков инбокса.
 *
 * Принцип — fail-closed: если секрет/подпись для канала не настроены в окружении,
 * вебхук отклоняется. Неаутентифицированный публичный вебхук — это уязвимость
 * (можно вбрасывать поддельные сообщения), поэтому без секрета приём не работает.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** Сравнение строк, устойчивое к атаке по времени (не утекает длина/содержимое секрета). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Проверка общего секрета вебхука.
 * @param expected секрет из окружения (если не задан — приём закрыт)
 * @param provided секрет из запроса (заголовок X-Webhook-Secret или ?secret=)
 */
export function checkWebhookSecret(
  expected: string | undefined,
  provided: string | null | undefined,
): boolean {
  if (!expected || !provided) return false;
  return safeEqual(expected, provided);
}

/**
 * Проверка подписи Meta (WhatsApp Cloud API).
 * Meta подписывает СЫРОЕ тело запроса: заголовок `X-Hub-Signature-256: sha256=<hex>`,
 * ключ — App Secret приложения (WHATSAPP_APP_SECRET).
 */
export function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string | undefined,
): boolean {
  if (!appSecret || !signatureHeader) return false;
  const expected =
    "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqual(expected, signatureHeader);
}
