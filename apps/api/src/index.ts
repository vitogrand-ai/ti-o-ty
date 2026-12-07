import { startConnectors } from "./connectors";
import { createApp } from "./app";
import { log } from "./lib/log";
import { startLoyaltyJobs } from "./lib/loyaltyJobs";
import { startNotifyJobs } from "./lib/notify";
import { startCareJobs } from "./lib/customerCare";
import { startAiDuty } from "./lib/aiDuty";

// Глобальные точки перехвата: одна упавшая фоновая задача не должна ронять API.
// Сюда же подключается Sentry/GlitchTip (captureException) при необходимости.
process.on("unhandledRejection", (reason) => {
  log("error", {
    event: "unhandledRejection",
    err: String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});
process.on("uncaughtException", (err) => {
  log("error", {
    event: "uncaughtException",
    err: String(err),
    stack: err.stack,
  });
});

const app = createApp();

const port = Number(process.env.API_PORT ?? 3001);
console.log(`🚀 Ти-О-Ту CRM API запущен на http://localhost:${port}`);

// Ежедневные задачи программы лояльности: сгорание партий, напоминания
// клиентам и подарки ко дню рождения.
startLoyaltyJobs();

// Каналы «Диалогов»: Telegram и ВКонтакте опрашиваются, почта проверяется
// по IMAP, WhatsApp (Wazzup) и формы сайта приходят вебхуками. Каналы без
// ключей просто не поднимаются.
startConnectors();

// Автоуведомления клиенту (доработка 7): досылка отложенного тихими часами,
// напоминания о невыкупленных заказах и просьба об отзыве после выдачи.
// Прогон начинается с проверки флага модуля — пока он выключен, это одно
// дешёвое чтение настройки раз в полчаса и ни одного сообщения наружу.
startNotifyJobs();
startCareJobs();

// ИИ-дежурный: раз в минуту отвечает клиентам вне рабочих часов. Пока в
// «Настройках» режим «Выключен» (умолчание), проход — одно чтение настройки.
// AI_DUTY=0 в окружении глушит его совсем (например, на копии с живыми ключами).
void startAiDuty();

// Адрес прослушивания. В проде за nginx API слушает только localhost
// (API_HOST=127.0.0.1) — иначе порт 3002 торчал бы в интернет в обход
// reverse-proxy вместе с его TLS, лимитами и заголовками безопасности.
// По умолчанию поведение Bun не меняем, чтобы не ломать разработку.
const hostname = process.env.API_HOST;

export default {
  port,
  ...(hostname ? { hostname } : {}),
  fetch: app.fetch,
};
