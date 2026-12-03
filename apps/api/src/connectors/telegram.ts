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
 * Telegram для бизнеса (порт из VIVA RENT): владелец подключает бота к
 * рабочему аккаунту в Настройках Telegram → Telegram для бизнеса → Чат-боты.
 * Тогда личные переписки аккаунта приходят боту как `business_message`, а
 * ответ с `business_connection_id` уходит клиенту от имени рабочего аккаунта.
 * Нужны Telegram Premium на аккаунте и «Business Mode» у бота в @BotFather.
 *
 * ENV:
 *   TELEGRAM_BOT_TOKEN — токен бота от @BotFather
 *   TELEGRAM_INTAKE    — «webhook», если приём всё же делается вебхуком
 *   TELEGRAM_API_BASE  — зеркало Bot API (см. deploy/tg-proxy-worker.js)
 *   TELEGRAM_PROXY     — HTTP-прокси до Telegram. С домашнего сервера
 *                        viva-home Telegram недоступен; прокси — туннель
 *                        viva-tg-tunnel на финский сервер, общий с VIVA RENT
 *                        (http://127.0.0.1:8888). TLS до Telegram сквозной.
 */
import { prisma } from "../db";
import { ingestIncoming } from "../lib/inbox";
import { log } from "../lib/log";
import { intakeResult, intakeStarted } from "../lib/messengerHealth";
import { isTelegramGroup, telegramGroupIdReply } from "../lib/telegramGroup";
import {
  businessDirection,
  businessReplyAvailability,
  businessSendError,
  isBusinessPeerInvalid,
} from "../lib/telegramBusiness";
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

/** Все запросы к Bot API — через этот fetch: он подставляет прокси, если задан. */
function tgFetch(url: string, init: RequestInit): Promise<Response> {
  const proxy = process.env.TELEGRAM_PROXY;
  return fetch(url, { ...init, ...(proxy ? { proxy } : {}) });
}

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
      res = await tgFetch(`${API}${token}/${method}`, {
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

  // Переписка рабочего аккаунта (Telegram для бизнеса) — отвечаем от его имени
  const convo = await prisma.conversation.findUnique({
    where: { channel_externalId: { channel: "TELEGRAM", externalId: chatId } },
    select: { id: true, tgBusinessConnId: true },
  });
  const connId = convo?.tgBusinessConnId;
  if (connId) {
    const incoming = await prisma.message.findFirst({
      where: { conversationId: convo.id, direction: "IN" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const availability = businessReplyAvailability(incoming?.createdAt ?? null);
    if (!availability.allowed) throw new Error(availability.reason!);
  }
  const send = (id?: string | null) =>
    tgCall<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text,
      ...(id ? { business_connection_id: id } : {}),
    });

  try {
    const sent = await send(connId);
    return { externalId: String(sent.message_id) };
  } catch (err) {
    // После переподключения бота Telegram выдаёт новый id подключения, старый
    // отвечает BUSINESS_PEER_INVALID. Используем только подключение того же владельца.
    if (!connId || !isBusinessPeerInvalid(err)) throw businessSendError(err);
    let rightsError: unknown;
    try {
      await checkTelegramConnection(connId);
    } catch (error) {
      rightsError = error;
    }
    const old = await prisma.setting.findUnique({
      where: { key: `telegram-business:${connId}` },
    });
    const ownerId = (old?.value as { ownerId?: number } | null)?.ownerId;
    const connections = ownerId
      ? await prisma.setting.findMany({
          where: { key: { startsWith: "telegram-business:" } },
          orderBy: { updatedAt: "desc" },
        })
      : [];
    const fresh = connections
      .map(
        (x) =>
          x.value as {
            id: string;
            ownerId: number;
            enabled: boolean;
            canReply: boolean;
          },
      )
      .find(
        (x) =>
          x.ownerId === ownerId && x.enabled && x.canReply && x.id !== connId,
      );
    if (!fresh && rightsError) throw rightsError;
    if (!fresh)
      throw new Error(
        "Telegram не разрешает ответ в этом чате. Проверьте подключение бизнес-бота, доступ к чату и наличие сообщения клиента за последние 24 часа.",
      );
    const receipt = await send(fresh.id);
    await prisma.conversation.updateMany({
      where: { channel: "TELEGRAM", externalId: chatId },
      data: { tgBusinessConnId: fresh.id },
    });
    return { externalId: String(receipt.message_id) };
  }
}

/** Вызов метода Bot API с файлами (multipart) — для отправки фото. */
async function tgUpload(method: string, form: FormData): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Telegram не настроен (TELEGRAM_BOT_TOKEN)");

  const res = await tgFetch(`${API}${token}/${method}`, {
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
  originals = false,
): Promise<number> {
  if (originals) {
    let sent = 0;
    for (let i = 0; i < files.length; i += ALBUM_LIMIT) {
      const chunk = files.slice(i, i + ALBUM_LIMIT);
      const form = new FormData();
      form.append("chat_id", chatId);
      if (chunk.length === 1) {
        form.append("document", chunk[0].blob, chunk[0].name);
        if (caption) form.append("caption", caption.slice(0, 1024));
        await tgUpload("sendDocument", form);
      } else {
        form.append(
          "media",
          JSON.stringify(
            chunk.map((_, idx) => ({
              type: "document",
              media: "attach://f" + idx,
              ...(idx === 0 && caption
                ? { caption: caption.slice(0, 1024) }
                : {}),
            })),
          ),
        );
        chunk.forEach((file, idx) =>
          form.append("f" + idx, file.blob, file.name),
        );
        await tgUpload("sendMediaGroup", form);
      }
      sent += chunk.length;
      caption = "";
    }
    return sent;
  }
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

interface TgMessage {
  photo?: { file_id: string; file_size?: number }[];
  video?: { file_id: string; file_name?: string };
  document?: { file_id: string; file_name?: string };
  message_id: number;
  chat: {
    id: number;
    type?: string;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  from?: {
    id?: number;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  text?: string;
  caption?: string;
  contact?: { phone_number?: string };
  /** Telegram для бизнеса: через какое подключение пришло */
  business_connection_id?: string;
  /** Сообщение отправил наш бот от имени аккаунта (ответ из CRM) */
  sender_business_bot?: unknown;
}

function telegramMedia(
  m: TgMessage,
): import("@crmbase/shared").MessageAttachment[] {
  const photo = m.photo?.at(-1);
  if (photo)
    return [{ kind: "image", url: "telegram:" + photo.file_id, name: "Фото" }];
  if (m.video)
    return [
      {
        kind: "video",
        url: "telegram:" + m.video.file_id,
        name: m.video.file_name ?? "Видео",
      },
    ];
  if (m.document)
    return [
      {
        kind: "file",
        url: "telegram:" + m.document.file_id,
        name: m.document.file_name ?? "Файл",
      },
    ];
  return [];
}

/** Ссылка с токеном бота остаётся на сервере. */
export async function fetchTelegramMedia(fileId: string): Promise<Response> {
  if (!/^[\w-]+$/.test(fileId)) throw new Error("Неверный идентификатор файла");
  const file = await tgCall<{ file_path?: string }>("getFile", {
    file_id: fileId,
  });
  if (!file.file_path || file.file_path.includes(".."))
    throw new Error("Файл недоступен в Telegram");
  const base = (
    process.env.TELEGRAM_API_BASE ?? "https://api.telegram.org"
  ).replace(/\/$/, "");
  return tgFetch(
    base + "/file/bot" + process.env.TELEGRAM_BOT_TOKEN + "/" + file.file_path,
    { signal: AbortSignal.timeout(20000) },
  );
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  business_message?: TgMessage;
  edited_business_message?: TgMessage;
  business_connection?: {
    id: string;
    user?: { id: number };
    is_enabled?: boolean;
    can_reply?: boolean;
    rights?: { can_reply?: boolean };
  };
}

/**
 * Типы апдейтов. Business-апдейты по умолчанию НЕ приходят — их надо
 * перечислить явно.
 */
const ALLOWED_UPDATES = [
  "message",
  "business_connection",
  "business_message",
  "edited_business_message",
];

/** Подключение → id владельца аккаунта, чтобы отличать его сообщения */
const businessOwners = new Map<string, number>();

/**
 * Режим приёма. По умолчанию опрос: он работает везде, где есть исходящая
 * связь с Telegram, тогда как вебхук требует, чтобы Telegram сам достучался
 * до сервера, — с прода это не проходит.
 */
export const telegramWebhookMode = () =>
  process.env.TELEGRAM_INTAKE === "webhook";

/** Проверка сети, способа приёма и прав подключения без отправки сообщений. */
export async function checkTelegramConnection(
  connectionId?: string,
): Promise<void> {
  if (connectionId) {
    const connection = await tgCall<{
      id: string;
      user?: { id: number };
      is_enabled?: boolean;
      can_reply?: boolean;
      rights?: { can_reply?: boolean };
    }>(
      "getBusinessConnection",
      { business_connection_id: connectionId },
      [10_000],
    );
    const canReply =
      connection.rights?.can_reply ?? connection.can_reply ?? false;
    if (!connection.is_enabled)
      throw new Error(
        "Бизнес-бот Telegram отключён. Подключите его в настройках Telegram для бизнеса",
      );
    if (!canReply)
      throw new Error(
        "У бизнес-бота Telegram выключено право ответа. Включите право ответа и доступ к чатам в настройках Telegram для бизнеса",
      );
    await prisma.setting.upsert({
      where: { key: `telegram-business:${connectionId}` },
      create: {
        key: `telegram-business:${connectionId}`,
        value: {
          id: connectionId,
          ownerId: connection.user?.id ?? null,
          enabled: !!connection.is_enabled,
          canReply,
        },
      },
      update: {
        value: {
          id: connectionId,
          ownerId: connection.user?.id ?? null,
          enabled: !!connection.is_enabled,
          canReply,
        },
      },
    });
    return;
  }
  const info = await tgCall<{
    url?: string;
    last_error_date?: number;
    pending_update_count?: number;
  }>("getWebhookInfo", {}, [10_000]);
  if (telegramWebhookMode()) {
    const base = process.env.PUBLIC_API_URL;
    const secret = process.env.INBOX_WEBHOOK_SECRET;
    if (!base || !secret) throw new Error("Не задан адрес или секрет Telegram");
    const expected = `${base.replace(/\/$/, "")}/api/inbox/telegram?secret=${encodeURIComponent(secret)}`;
    if (info.url !== expected) {
      await tgCall(
        "setWebhook",
        { url: expected, allowed_updates: ALLOWED_UPDATES },
        [10_000],
      );
    } else if (
      info.last_error_date &&
      info.last_error_date * 1000 > Date.now() - 300_000 &&
      info.pending_update_count
    )
      throw new Error("Telegram не может доставить входящие сообщения");
  } else if (info.url) await tgCall("deleteWebhook", {}, [10_000]);
}

/**
 * Приём одного обновления из вебхука. Telegram повторяет доставку, пока не
 * получит 200, поэтому роут отвечает успехом даже на неизвестный тип события.
 */
export async function handleTelegramWebhook(body: unknown): Promise<number> {
  const u = body as TgUpdate | null;
  if (!u) return 0;
  return (await ingestUpdate(u)) ? 1 : 0;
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
    await tgCall("setWebhook", { url, allowed_updates: ALLOWED_UPDATES });
    log("info", { event: "telegramWebhookRegistered" });
  } catch (err) {
    log("error", { event: "telegramWebhookFailed", err: String(err) });
  }
}

/** Кладёт апдейт в «Диалоги». Возвращает true, если сообщение принято. */
async function ingestUpdate(u: TgUpdate): Promise<boolean> {
  // Бота подключили к аккаунту или отключили — запоминаем владельца
  const bc = u.business_connection;
  if (bc) {
    if (bc.user?.id) businessOwners.set(bc.id, bc.user.id);
    await prisma.setting.upsert({
      where: { key: `telegram-business:${bc.id}` },
      create: {
        key: `telegram-business:${bc.id}`,
        value: {
          id: bc.id,
          ownerId: bc.user?.id ?? null,
          enabled: bc.is_enabled ?? false,
          canReply: bc.rights?.can_reply ?? bc.can_reply ?? false,
        },
      },
      update: {
        value: {
          id: bc.id,
          ownerId: bc.user?.id ?? null,
          enabled: bc.is_enabled ?? false,
          canReply: bc.rights?.can_reply ?? bc.can_reply ?? false,
        },
      },
    });
    log("info", {
      event: "telegramBusinessConnection",
      enabled: bc.is_enabled,
      canReply: bc.rights?.can_reply ?? bc.can_reply,
    });
    return false;
  }

  if (u.business_message || u.edited_business_message) {
    await ingestBusiness(
      (u.business_message ?? u.edited_business_message)!,
      !!u.edited_business_message,
    );
    return true;
  }

  const m = u.message;
  if (!m) return false;
  // Рабочие группы не являются клиентскими обращениями.
  if (isTelegramGroup(m.chat)) {
    const reply = telegramGroupIdReply(m.chat, m.text ?? "");
    if (reply)
      await tgCall("sendMessage", { chat_id: String(m.chat.id), text: reply });
    return true;
  }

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
    attachments: telegramMedia(m),
  });
  return true;
}

/**
 * Личная переписка рабочего аккаунта (Telegram для бизнеса). Пишут обе
 * стороны: клиент — входящее, владелец со своего телефона — исходящее.
 * Контакт берём из чата: в личке он один и тот же в обе стороны.
 */
async function ingestBusiness(bm: TgMessage, edited = false) {
  // Ответ, который бот отправил из CRM, уже записан в историю при отправке
  // Эхо других отправленных сообщений тоже сохраняем; id канала убирает дубли.

  const connId = bm.business_connection_id ?? null;
  if (connId && !businessOwners.has(connId)) {
    const cached = await prisma.setting.findUnique({
      where: { key: `telegram-business:${connId}` },
    });
    const cachedOwner = (cached?.value as { ownerId?: number } | null)?.ownerId;
    if (cachedOwner) businessOwners.set(connId, cachedOwner);
  }
  const ownerId = connId ? (businessOwners.get(connId) ?? null) : null;
  const direction = businessDirection(bm, ownerId);
  const chat = bm.chat;
  const text = bm.text ?? bm.caption ?? "[вложение]";
  const phone = bm.contact?.phone_number;

  await ingestIncoming({
    channel: "TELEGRAM",
    externalId: String(chat.id),
    contactName: contactName(chat),
    contactHandle: phone ?? (chat.username ? `@${chat.username}` : undefined),
    text: phone ? `${text}\nТелефон: ${phone}` : text,
    externalMessageId: String(bm.message_id),
    attachments: telegramMedia(bm),
    direction,
    tgBusinessConnId: connId,
    edited,
  });
}

/**
 * Цикл опроса. Перезапускается сам при сетевых сбоях: одна ошибка не должна
 * останавливать приём сообщений.
 */
export function startTelegramPolling(): void {
  // В режиме вебхука опрос не нужен: Telegram запрещает оба способа сразу
  if (!telegramConfigured() || telegramWebhookMode()) return;
  intakeStarted("TELEGRAM");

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
            allowed_updates: ALLOWED_UPDATES,
          },
          [POLL_TIMEOUT_MS],
        );
        for (const u of updates) {
          try {
            await ingestUpdate(u);
            offset = u.update_id + 1;
          } catch (err) {
            // Одно плохое сообщение не должно ронять весь опрос
            log("error", {
              event: "telegramIngestFailed",
              err: String(err),
            });
            throw err;
          }
        }
        intakeResult("TELEGRAM", true);
      } catch (err) {
        intakeResult("TELEGRAM", false);
        log("error", { event: "telegramPollFailed", err: String(err) });
        // Пауза перед повтором, чтобы не долбить API при недоступности сети
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };

  void loop();
  log("info", { event: "telegramPollingStarted" });
}
