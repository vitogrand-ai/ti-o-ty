/**
 * Service worker CRM «Ти-О-Ту» (доработка 7, п. 9).
 *
 * Задача узкая: дать поставить CRM на планшет приёмки и телефон мастера как
 * обычное приложение и пережить короткий разрыв связи — в подвале и в цехе
 * связь пропадает регулярно.
 *
 * Чего здесь намеренно НЕТ: кеширования ответов API. CRM показывает деньги,
 * остатки и статусы вещей; отданный из кеша устаревший ответ хуже честной
 * ошибки «нет сети» — по нему можно выдать чужой заказ или принять оплату
 * дважды. Кешируем только оболочку приложения: разметку, скрипты, стили.
 */

// Версию поднимаем при каждом изменении файла — иначе браузер оставит старый
// кеш оболочки, и после деплоя пользователь увидит вчерашнюю сборку.
const CACHE = "tiocrm-shell-v1";

/** Что кладём в кеш сразу при установке. */
const SHELL = ["/", "/index.html", "/favicon.ico", "/logo-mark.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      // Одна недоступная иконка не должна срывать установку целиком
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

/** Запрос к нашему API — такие мимо кеша, всегда в сеть. */
function isApi(url) {
  return url.pathname.startsWith("/api/") || url.pathname.startsWith("/o/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Чужие домены (шрифты Google) и API оставляем браузеру как есть
  if (url.origin !== self.location.origin || isApi(url)) return;

  // Переходы по адресам SPA: сеть, а при её отсутствии — сохранённая оболочка.
  // Роутинг дальше отработает на клиенте.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match("/index.html").then((hit) => hit ?? Response.error()),
      ),
    );
    return;
  }

  // Статика собирается Vite с хешем в имени, поэтому «из кеша, потом сеть»
  // безопасно: изменившийся файл приходит под новым именем.
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      });
    }),
  );
});
