/**
 * Редакция секретов вебхуков в строках лога запросов (hono/logger).
 *
 * Секреты приходят в URL: в пути (/api/inbox/telegram/<секрет>) и в query
 * (?secret=…, ?hub.verify_token=…). hono/logger пишет полный путь с query в
 * stdout — без редакции секрет утекает в логи VM, и по нему можно вбрасывать
 * поддельные входящие. Предпочтительный способ передачи секрета — заголовок
 * (X-Webhook-Secret / X-Telegram-Bot-Api-Secret-Token): он в лог не попадает.
 */
export function redactSecrets(s: string): string {
  return s
    .replace(/(\/(?:care-survey|order|o)\/)[^/?\s]+/g, "$1***")
    .replace(/(\/telegram\/)[^/?\s]+/g, "$1***")
    .replace(/([?&](?:secret|hub\.verify_token)=)[^&\s]+/gi, "$1***");
}
