/**
 * Зеркало Telegram Bot API на Cloudflare Workers.
 *
 * Зачем: с сервера в Яндекс.Облаке подсети Telegram отрезаны в обе стороны —
 * ни опрос getUpdates наружу, ни вебхук снаружи не проходят. Cloudflare с
 * сервера доступен, а до Telegram достучаться умеет, поэтому работает
 * посредником:
 *
 *   Telegram → /hook → CRM           (входящие сообщения)
 *   CRM      → /bot<токен>/<метод> → Telegram   (ответы менеджера)
 *
 * Развёртывание (бесплатный тариф, ~100 тыс. запросов в сутки):
 *  1. dash.cloudflare.com → Workers & Pages → Create → Worker. Вставить этот
 *     файл целиком в редактор, Deploy. Адрес вида
 *     https://tg-proxy.<аккаунт>.workers.dev.
 *  2. Settings → Variables: добавить два секрета
 *       TG_SECRET       — произвольная строка (openssl rand -hex 16);
 *                         ею Telegram подписывает свои запросы;
 *       CRM_WEBHOOK_URL — https://tiocrm.ru/api/inbox/telegram?secret=<INBOX_WEBHOOK_SECRET>
 *  3. В /etc/tiocrm/api.env добавить строку
 *       TELEGRAM_API_BASE=https://tg-proxy.<аккаунт>.workers.dev
 *     и перезапустить tiocrm-api.
 *  4. Один раз зарегистрировать вебхук (с любой машины, где открыт Telegram):
 *       curl "https://api.telegram.org/bot<ТОКЕН>/setWebhook" \
 *         -H "Content-Type: application/json" \
 *         -d '{"url":"https://tg-proxy.<аккаунт>.workers.dev/hook",
 *              "secret_token":"<TG_SECRET>","allowed_updates":["message"]}'
 */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // ── Входящие: Telegram шлёт обновление, передаём его в CRM ──
    if (url.pathname === "/hook") {
      // Подпись Telegram: без неё кто угодно мог бы вбросить сообщение
      if (
        request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TG_SECRET
      ) {
        return new Response("forbidden", { status: 403 });
      }
      const res = await fetch(env.CRM_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: await request.text(),
      });
      // Telegram повторяет доставку, пока не увидит 200, — так сообщение не
      // потеряется, если CRM была недоступна.
      return new Response(res.ok ? "ok" : "retry", {
        status: res.ok ? 200 : 502,
      });
    }

    // ── Исходящие: CRM зовёт метод Bot API через нас ──
    if (url.pathname.startsWith("/bot") || url.pathname.startsWith("/file/bot")) {
      const headers = new Headers();
      const ct = request.headers.get("Content-Type");
      // Пробрасываем только тип тела: остальные заголовки (Host, CF-*)
      // Telegram сбили бы с толку, а multipart с фото уйдёт потоком.
      if (ct) headers.set("Content-Type", ct);
      return fetch(`https://api.telegram.org${url.pathname}${url.search}`, {
        method: request.method,
        headers,
        body: request.method === "GET" ? undefined : request.body,
      });
    }

    return new Response("not found", { status: 404 });
  },
};
