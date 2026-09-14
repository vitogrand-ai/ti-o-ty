/**
 * Telegram — бот @ti_o_ty_bot.
 *
 * Приём — опросом getUpdates. Вебхук с прода не годится: входящие соединения
 * от Telegram до сервера не доходят (проверено по логам nginx 14.09.2026).
 *
 * Сеть до Telegram с прода «моргает»: из адресов Bot API отвечает только
 * 149.154.167.220 (прописан в /etc/hosts, иначе DNS отдаёт нерабочий IPv6),
 * да и на нём часть попыток открыть соединение теряется — TCP-рукопожатие не
 * проходит вовсе. Установленное соединение отвечает за ~150 мс. Отсюда
 * тактика, проверенная в VIVA RENT: короткий таймаут и быстрый повтор.
 *
 * ENV:
 *   TELEGRAM_BOT_TOKEN — токен бота от @BotFather
 *   TELEGRAM_INTAKE    — «webhook», если приём всё же делается вебхуком
 *   TELEGRAM_API_BASE  — зеркало Bot API (см. deploy/tg-proxy-worker.js)
 */
import { ingestIncoming } from "../lib/inbox";
import { log } from "../lib/log";
import { sendWazzupTelegram } from "./wazzup";

/**
 * Адрес Bot API. С прода до `api.telegram.org` не достучаться (блокировка в
 * обе стороны), поэтому там подставляют зеркало-прокси — см.
 * `deploy/tg-proxy-worker.js`.
 */
const API = `${(
  process.env.TELEGRAM_API_BASE ?? "https://api.telegram.org"
).replace(/\/$/, "")}/bot`;

export const telegramConfigured = () => !!process.env.TELEGRAM_BOT_TOKEN;

/**
 * Таймауты попыток обычного вызова. Первая короткая: ждать десять секунд там,
 * где живой ответ приходит за десятую долю секунды, незачем — дешевле начать
 * соединение заново.
 */
const CALL_TIMEOUTS_MS = [4_000, 5_000, 7_000, 9_000];
/** Пауза между повторами */
const RETRY_MS = 400;
/** Длинный опрос держит соединение сам — ему нужен свой запас времени */
const POLL_TIMEOUT_SEC = 25;
const POLL_TIMEOUT_MS = (POLL_TIMEOUT_SEC + 10) * 1000;

/**
 * Вызов метода Bot API с повторами.
 *
 * Повторяем только когда ответа не было вовсе или Telegram сам просит подождать
 * (429/5xx): при таком сбое сообщение до клиента не дошло и дубля не будет.
 * Ошибку самого запроса (нет прав, чат закрыт) повтор не исправит.
 */
async function tgCall<T = unknown>(
  method: string,
  params: Record<string, unknown>,
  timeouts: number[] = CALL_TIMEOUTS_MS,
): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Telegram не настроен (TELEGRAM_BOT_TOKEN)");

  let last: Error = new Error(`Telegram ${method}: попытка не выполнена`);
  for (const [i, timeoutMs] of timeouts.entries()) {
    const isLast = i === timeouts.length - 1;
    let res: Response;
    try {
      res = await fetch(`${API}${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      last = new Error(
        `Telegram ${method}: нет связи за ${Math.round(timeoutMs / 1000)} с (${String(err)})`,
      );
      if (isLast) throw last;
      await new Promise((r) => setTimeout(r, RETRY_MS));
      continue;
    }

    const data = (await res.json().catch(() => null)) as {
      ok: boolean;
      result?: T;
      description?: string;
    } | null;
    if (data?.ok) return data.result as T;

    const err = new Error(
      `Telegram ${method}: ${res.status} ${data?.description ?? ""}`.trim(),
    );
    // Сам запрос неверен — повторять нечего
    if (res.status < 500 && res.status !== 429) throw err;
    last = err;
    if (isLast) throw last;
    await new Promise((r) => setTimeout(r, RETRY_MS * (i + 1)));
  }
  throw last;
}

/** Ответ клиенту в чат. */
export async function sendTelegram(chatId: string, text: string) {
  // Диалог, пришедший через Wazzup (externalId «wz:...»), и отвечает через
  // Wazzup: он привязан к личному аккаунту, боту этот чат недоступен.
  if (chatId.startsWith("wz:")) {
    await sendWazzupTelegram(chatId.slice(3), text);
    return;
  }
  await tgCall("sendMessage", { chat_id: chatId, text });
}

/** Вызов метода Bot API с файлами (multipart) — для отправки фото. */
async function tgUpload(method: string, form: FormData): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Telegram не настроен (TELEGRAM_BOT_TOKEN)");

  const res = await fetch(`${API}${token}/${method}`, {
    method: "POST",
    body: form,
  });
  const data = (await res.json()) as { ok: boolean; description?: string };
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description}`);
}

/** Файл для отправки в чат: содержимое и имя. */
export interface TgFile {
  blob: Blob;
  name: string;
  /** Картинка уходит альбомом, остальное — документом */
  isImage: boolean;
}

/** Телеграм принимает не больше 10 вложений в одном альбоме. */
const ALBUM_LIMIT = 10;

/**
 * Отправка файлов заказа в группу: картинки — альбомами по 10, прочее —
 * документами. Подпись ставится на первый элемент первого альбома, как это
 * делает сам Telegram (у альбома одна подпись на всю пачку).
 */
export async function sendTelegramFiles(
  chatId: string,
  files: TgFile[],
  caption: string,
): Promise<number> {
  const images = files.filter((f) => f.isImage);
  const docs = files.filter((f) => !f.isImage);
  let sent = 0;
  let captionLeft: string | null = caption;

  for (let i = 0; i < images.length; i += ALBUM_LIMIT) {
    const chunk = images.slice(i, i + ALBUM_LIMIT);
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append(
      "media",
      JSON.stringify(
        chunk.map((_f, idx) => ({
          type: "photo",
          media: `attach://f${idx}`,
          ...(idx === 0 && captionLeft ? { caption: captionLeft } : {}),
        })),
      ),
    );
    for (const [idx, f] of chunk.entries())
      form.append(`f${idx}`, f.blob, f.name);
    await tgUpload("sendMediaGroup", form);
    captionLeft = null;
    sent += chunk.length;
  }

  for (const f of docs) {
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("document", f.blob, f.name);
    if (captionLeft) {
      form.append("caption", captionLeft);
      captionLeft = null;
    }
    await tgUpload("sendDocument", form);
    sent += 1;
  }

  // Ни одного файла — хотя бы текстом, чтобы в группе остался след
  if (sent === 0 && captionLeft) await sendTelegram(chatId, captionLeft);
  return sent;
}

/** Имя контакта из полей Telegram: имя с фамилией либо @ник. */
function contactName(from: {
  first_name?: string;
  last_name?: string;
  username?: string;
}): string {
  const full = [from.first_name, from.last_name].filter(Boolean).join(" ");
  return full || (from.username ? `@${from.username}` : "Гость Telegram");
}

interface TgUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number };
    from?: {
      first_name?: string;
      last_name?: string;
      username?: string;
    };
    text?: string;
    caption?: string;
    contact?: { phone_number?: string };
  };
}

/**
 * Режим приёма. По умолчанию опрос: он работает везде, где есть исходящая
 * связь с Telegram, тогда как вебхук требует, чтобы Telegram сам достучался
 * до сервера, — с прода это не проходит.
 */
export const telegramWebhookMode = () =>
  process.env.TELEGRAM_INTAKE === "webhook";

/**
 * Приём одного обновления из вебхука. Telegram повторяет доставку, пока не
 * получит 200, поэтому роут отвечает успехом даже на неизвестный тип события.
 */
export async function handleTelegramWebhook(body: unknown): Promise<number> {
  const u = body as TgUpdate | null;
  if (!u?.message) return 0;
  await ingestUpdate(u);
  return 1;
}

/**
 * Регистрация адреса вебхука в Telegram. С прода вызов обычно не проходит
 * (исходящие к Bot API заблокированы) — тогда адрес прописывают снаружи
 * методом setWebhook, а канал всё равно работает.
 */
export async function registerTelegramWebhook(): Promise<void> {
  const base = process.env.PUBLIC_API_URL;
  if (!telegramConfigured() || !telegramWebhookMode() || !base) return;

  const secret = process.env.INBOX_WEBHOOK_SECRET ?? "";
  const url = `${base.replace(/\/$/, "")}/api/inbox/telegram${
    secret ? `?secret=${encodeURIComponent(secret)}` : ""
  }`;
  try {
    await tgCall("setWebhook", { url, allowed_updates: ["message"] });
    log("info", { event: "telegramWebhookRegistered" });
  } catch (err) {
    log("error", { event: "telegramWebhookFailed", err: String(err) });
  }
}

/** Кладёт входящее сообщение в «Диалоги». */
async function ingestUpdate(u: TgUpdate) {
  const m = u.message;
  if (!m) return;

  // Текст либо подпись к вложению; голые вложения помечаем явно
  const text = m.text ?? m.caption ?? "[вложение]";
  const from = m.from ?? {};
  // Если клиент прислал контакт — телефон поможет привязать карточку
  const phone = m.contact?.phone_number;

  await ingestIncoming({
    channel: "TELEGRAM",
    externalId: String(m.chat.id),
    contactName: contactName(from),
    contactHandle: phone ?? (from.username ? `@${from.username}` : undefined),
    text: phone ? `${text}\nТелефон: ${phone}` : text,
    externalMessageId: String(m.message_id),
  });
}

/**
 * Цикл опроса. Перезапускается сам при сетевых сбоях: одна ошибка не должна
 * останавливать приём сообщений.
 */
export function startTelegramPolling(): void {
  // В режиме вебхука опрос не нужен: Telegram запрещает оба способа сразу
  if (!telegramConfigured() || telegramWebhookMode()) return;

  let offset = 0;
  const stopped = false;

  const loop = async () => {
    // Вебхук и опрос взаимно исключают друг друга: пока в Telegram записан
    // адрес вебхука, getUpdates отвечает 409 и сообщения не приходят.
    await tgCall("deleteWebhook", {}).catch((err) =>
      log("error", { event: "telegramDeleteWebhookFailed", err: String(err) }),
    );

    while (!stopped) {
      try {
        const updates = await tgCall<TgUpdate[]>(
          "getUpdates",
          {
            offset,
            // Длинный опрос: соединение висит до нового сообщения
            timeout: POLL_TIMEOUT_SEC,
            allowed_updates: ["message"],
          },
          [POLL_TIMEOUT_MS],
        );
        for (const u of updates) {
          offset = u.update_id + 1;
          try {
            await ingestUpdate(u);
          } catch (err) {
            // Одно плохое сообщение не должно ронять весь опрос
            log("error", {
              event: "telegramIngestFailed",
              err: String(err),
            });
          }
        }
      } catch (err) {
        log("error", { event: "telegramPollFailed", err: String(err) });
        // Пауза перед повтором, чтобы не долбить API при недоступности сети
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };

  void loop();
  log("info", { event: "telegramPollingStarted" });
}
