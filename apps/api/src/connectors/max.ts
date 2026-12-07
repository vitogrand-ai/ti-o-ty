/**
 * MAX — национальный мессенджер (Bot API).
 * Док: https://dev.max.ru/docs-api:
 *  - базовый URL — https://platform-api2.max.ru;
 *  - токен ТОЛЬКО в заголовке `Authorization: <token>` (без Bearer);
 *  - отправка: POST /messages?chat_id=… с телом { text } (до 4000 символов);
 *  - обновления: GET /updates?marker=…&timeout=… (long-polling).
 *
 * ENV:
 *   MAX_BOT_TOKEN   — токен бота (получить у бота-помощника MasterBot в MAX)
 *   MAX_API_URL     — базовый URL API (по умолчанию https://platform-api2.max.ru)
 */
import { ingestIncoming } from "../lib/inbox";
import { log } from "../lib/log";
import { intakeResult, intakeStarted } from "../lib/messengerHealth";
import { parseWazzupMaxTarget } from "../lib/wazzupMax";
import { sendWazzupMax, wazzupConfigured } from "./wazzup";

const API = () => process.env.MAX_API_URL ?? "https://platform-api2.max.ru";

export const maxConfigured = () =>
  !!process.env.MAX_BOT_TOKEN || wazzupConfigured();

/** Отправка сообщения в чат MAX */
export async function sendMax(chatId: string, text: string) {
  const target = parseWazzupMaxTarget(chatId);
  if (target) {
    return sendWazzupMax(target.channelId, target.chatId, text);
  }
  const token = process.env.MAX_BOT_TOKEN;
  if (!token) throw new Error("MAX не настроен (MAX_BOT_TOKEN)");
  const url = `${API()}/messages?chat_id=${encodeURIComponent(chatId)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: token },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok)
    throw new Error(
      `MAX API ${res.status}: ${await res.text().catch(() => "")}`,
    );
  const sent = (await res.json()) as { message?: { body?: { mid?: string } } };
  return { externalId: sent.message?.body?.mid };
}

/**
 * Какие события MAX считаем сообщениями клиента. Кроме них бот получает
 * служебные апдейты (`bot_started`, `bot_added`, `message_callback`…) —
 * текста в них нет, в диалог их не кладём.
 */
const MESSAGE_UPDATES = new Set(["message_created", "message_edited"]);

/** Разбор апдейта MAX (вебхук или long-polling) и запись в инбокс */
export async function handleMaxUpdate(update: any): Promise<void> {
  // Тип есть только у настоящих апдейтов; при ручном вызове (тесты, отладка)
  // его может не быть — тогда ориентируемся на наличие message
  const type = update?.update_type;
  if (type && !MESSAGE_UPDATES.has(type)) return;
  const m = update?.message ?? update;
  const chatId =
    m?.recipient?.chat_id ?? m?.recipient?.user_id ?? update?.chat_id;
  if (!chatId) {
    // Текст апдейта не логируем — в нём переписка клиента (ПДн)
    log("error", { event: "maxUpdateNoChatId", type: String(type ?? "?") });
    return;
  }
  const sender = m?.sender ?? {};
  const text = m?.body?.text ?? m?.text ?? "[вложение]";
  await ingestIncoming({
    channel: "MAX",
    externalId: String(chatId),
    contactName: sender.name ?? "Контакт MAX",
    contactHandle: sender.username
      ? `@${sender.username}`
      : String(sender.user_id ?? chatId),
    text,
    externalMessageId: m?.body?.mid ? String(m.body.mid) : undefined,
  });
}

/**
 * Long-polling. Перезапускается сам при сетевых сбоях: одна ошибка не должна
 * останавливать приём сообщений.
 */
export function startMaxPolling(): void {
  const token = process.env.MAX_BOT_TOKEN;
  if (!token) return;
  intakeStarted("MAX");

  let marker = 0;
  const loop = async () => {
    for (;;) {
      try {
        const url = `${API()}/updates?timeout=30${marker ? `&marker=${marker}` : ""}`;
        // Клиентский таймаут обязателен: сервер MAX может молча «потерять»
        // долгий запрос (TCP жив, ответа нет) — без обрыва цикл зависает
        // навсегда, а long-polling не хранит очередь: апдейты теряются
        const res = await fetch(url, {
          headers: { Authorization: token },
          signal: AbortSignal.timeout(45_000),
        });
        // Ошибка API приходит JSON-ом без updates — без проверки статуса она
        // неотличима от «нет новых сообщений», и канал молчит без следов в логах
        if (!res.ok) {
          intakeResult("MAX", false);
          log("error", {
            event: "maxPollHttpError",
            status: res.status,
            body: (await res.text().catch(() => "")).slice(0, 300),
          });
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        const data: any = await res.json();
        const updates = data?.updates ?? data?.result ?? [];
        for (const upd of updates) {
          try {
            await handleMaxUpdate(upd);
          } catch (err) {
            // Один плохой апдейт не должен ронять весь опрос
            log("error", { event: "maxIngestFailed", err: String(err) });
            throw err;
          }
        }
        if (data?.marker) marker = data.marker;
        intakeResult("MAX", true);
      } catch (err) {
        intakeResult("MAX", false);
        log("error", { event: "maxPollFailed", err: String(err) });
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  };

  void loop();
  log("info", { event: "maxPollingStarted" });
}
