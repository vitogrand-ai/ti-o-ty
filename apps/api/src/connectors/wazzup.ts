/**
 * WhatsApp, Instagram, Telegram и MAX через агрегатор Wazzup24.
 *
 * Приём — вебхуком: Wazzup шлёт POST на публичный адрес CRM, поэтому канал
 * заработает только когда API доступен извне (туннель или домен). Адрес
 * регистрируется методом registerWazzupWebhook(). Один вебхук приносит все
 * каналы кабинета — разбираем их по chatType.
 * Отправка — POST /v3/message.
 *
 * ENV:
 *   WAZZUP_API_KEY       — ключ API из личного кабинета
 *   WAZZUP_CHANNEL_ID    — канал WhatsApp (если пусто, берём первый активный
 *                          канал этого транспорта из кабинета)
 *   WAZZUP_IG_CHANNEL_ID — канал Instagram
 *   WAZZUP_TG_CHANNEL_ID — канал Telegram (транспорт «tgapi»)
 *   PUBLIC_API_URL       — публичный адрес API (для регистрации вебхука)
 */
import { ingestIncoming } from "../lib/inbox";
import { providerAttachment } from "../lib/incomingMedia";
import { log } from "../lib/log";
import { wazzupMaxIncoming } from "../lib/wazzupMax";

const API = "https://api.wazzup24.com/v3";

/** Один id для ответа API и его копии в вебхуке. */
async function sendMessage(body: Record<string, string>) {
  const sent = await wazzupCall<{ messageId?: string }>("/message", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return { externalId: sent?.messageId };
}

export const wazzupConfigured = () => !!process.env.WAZZUP_API_KEY;

export async function wazzupCall<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const key = process.env.WAZZUP_API_KEY;
  if (!key) throw new Error("Wazzup не настроен (WAZZUP_API_KEY)");

  const res = await fetch(`${API}${path}`, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    let code = "";
    try {
      const error = JSON.parse(text)?.error;
      if (typeof error === "string" && /^[A-Z_0-9]+$/.test(error)) code = error;
    } catch {
      /* Ответ провайдера может быть HTML. */
    }
    throw new Error(`Wazzup ${path}: ${res.status} ${code}`.trim());
  }
  // Некоторые ручки (PATCH /webhooks) отвечают голой строкой «OK», а не JSON
  try {
    return (text ? JSON.parse(text) : null) as T;
  } catch {
    return null as T;
  }
}

interface WazzupChannel {
  channelId: string;
  transport: string;
  state: string;
  plainId?: string;
}

/** Список каналов кабинета — им же проверяем, жив ли ключ. */
export async function wazzupChannels(): Promise<WazzupChannel[]> {
  const data = await wazzupCall<WazzupChannel[]>("/channels");
  return Array.isArray(data) ? data : [];
}

/**
 * Канал нужного транспорта: из настроек либо первый подходящий из кабинета.
 * Транспорт Telegram в Wazzup называется «tgapi» (личный аккаунт по номеру).
 */
async function resolveChannelId(
  transport: "whatsapp" | "tgapi" | "instagram",
): Promise<string> {
  const fromEnv = {
    whatsapp: process.env.WAZZUP_CHANNEL_ID,
    tgapi: process.env.WAZZUP_TG_CHANNEL_ID,
    instagram: process.env.WAZZUP_IG_CHANNEL_ID,
  }[transport];
  if (fromEnv) return fromEnv;
  const channels = await wazzupChannels();
  const hit = channels.find(
    (c) => c.transport === transport && c.state === "active",
  );
  if (!hit) throw new Error(`В кабинете Wazzup нет канала ${transport}`);
  return hit.channelId;
}

/** Ответ клиенту в WhatsApp. */
export async function sendWazzup(phone: string, text: string) {
  const channelId = await resolveChannelId("whatsapp");
  return sendMessage({
    channelId,
    chatType: "whatsapp",
    chatId: phone.replace(/\D/g, ""),
    text,
  });
}

/**
 * Ответ в Telegram-диалог, пришедший через Wazzup (личный аккаунт, не бот).
 * Прямой Bot API с прод-сервера недоступен — Wazzup служит обходным путём.
 */
export async function sendWazzupTelegram(chatId: string, text: string) {
  const channelId = await resolveChannelId("tgapi");
  return sendMessage({ channelId, chatType: "telegram", chatId, text });
}

/** Ответ в MAX через рабочий номер, сохранённый в идентификаторе диалога. */
export async function sendWazzupMax(
  channelId: string,
  chatId: string,
  text: string,
) {
  return sendMessage({ channelId, chatType: "max", chatId, text });
}

/**
 * Ответ в Instagram — и в директ, и в комментарий под постом: Wazzup держит
 * их одним чатом, отвечать надо тем же chatId, что пришёл во входящем.
 */
export async function sendWazzupInstagram(chatId: string, text: string) {
  const channelId = await resolveChannelId("instagram");
  return sendMessage({ channelId, chatType: "instagram", chatId, text });
}

/**
 * Регистрация адреса вебхука в Wazzup. Вызывается при старте, если задан
 * публичный адрес API — иначе входящие приходить не будут.
 */
export async function registerWazzupWebhook(): Promise<void> {
  const base = process.env.PUBLIC_API_URL;
  if (!wazzupConfigured()) return;

  const secret = process.env.INBOX_WEBHOOK_SECRET ?? "";
  if (!base || !secret)
    throw new Error("Для Wazzup нужны PUBLIC_API_URL и INBOX_WEBHOOK_SECRET");
  const url = `${base.replace(/\/$/, "")}/api/inbox/wazzup${
    secret ? `?secret=${encodeURIComponent(secret)}` : ""
  }`;
  try {
    await wazzupCall("/webhooks", {
      method: "PATCH",
      body: JSON.stringify({
        webhooksUri: url,
        subscriptions: {
          messagesAndStatuses: true,
          channelsUpdates: true,
          contactsAndDealsCreation: false,
        },
      }),
    });
    log("info", { event: "wazzupWebhookRegistered" });
  } catch (err) {
    // Не критично для старта API: канал просто не будет принимать входящие
    log("error", { event: "wazzupWebhookFailed", err: String(err) });
    throw new Error("Не удалось зарегистрировать адрес доставки Wazzup");
  }
}

interface WazzupMessage {
  contentUri?: string;
  fileName?: string;
  messageId: string;
  channelId: string;
  chatId: string;
  chatType: string;
  isEcho?: boolean;
  isEdited?: boolean;
  dateTime?: string;
  text?: string;
  contact?: { name?: string; phone?: string; username?: string };
  type?: string;
}

/**
 * Разбор тела вебхука Wazzup. Исходящие (isEcho) сохраняем как OUT, включая
 * ответы с рабочего телефона. Повторы отсекает id сообщения. Все каналы:
 * WhatsApp кладём как WHATSAPP (ключ — телефон), Telegram — как TELEGRAM
 * с префиксом «wz:» в externalId, чтобы ответ ушёл обратно через Wazzup,
 * а не через Bot API (диалог принадлежит личному аккаунту, не боту).
 */
export async function handleWazzupWebhook(body: unknown): Promise<number> {
  // Сохраняем изменения авторизации в журнале. QR-коды и переписка в журнал не попадают.
  const updates = (body as { channelsUpdates?: unknown })?.channelsUpdates;
  if (Array.isArray(updates)) {
    for (const update of updates) {
      if (
        typeof update?.channelId !== "string" ||
        !/^[a-zA-Z0-9-]{1,80}$/.test(update.channelId) ||
        typeof update?.state !== "string" ||
        !/^[a-zA-Z][a-zA-Z_]{0,40}$/.test(update.state)
      )
        continue;
      log(update.state === "active" ? "info" : "warn", {
        event: "wazzupChannelStateChanged",
        channelId: update.channelId,
        state: update.state,
        providerTimestamp:
          typeof update.timestamp === "number" ? update.timestamp : undefined,
      });
    }
  }
  const messages = (body as { messages?: WazzupMessage[] })?.messages ?? [];
  let taken = 0;

  for (const m of messages) {
    const direction = m.isEcho ? ("OUT" as const) : ("IN" as const);
    const date = m.dateTime ? new Date(m.dateTime) : undefined;
    const sync = {
      direction,
      edited: m.isEdited,
      sentAt: date && Number.isFinite(date.getTime()) ? date : undefined,
    };
    const text = m.text ?? `[${m.type ?? "вложение"}]`;
    const chatType = (m.chatType ?? "whatsapp").toLowerCase();

    if (chatType === "telegram" || chatType === "tgapi") {
      const phone = (m.contact?.phone ?? "").replace(/\D/g, "");
      await ingestIncoming({
        ...sync,
        channel: "TELEGRAM",
        externalId: `wz:${m.chatId}`,
        contactName: m.contact?.name ?? (phone ? `+${phone}` : m.chatId),
        contactHandle: phone ? `+${phone}` : undefined,
        text,
        externalMessageId: m.messageId,
        attachments: providerAttachment(m),
      });
    } else if (chatType === "max") {
      await ingestIncoming({
        ...wazzupMaxIncoming(m),
        ...sync,
        attachments: providerAttachment(m),
      });
    } else if (chatType === "instagram") {
      // Директ и комментарии под постами Wazzup отдаёт одним чатом; отвечаем
      // тем же chatId, поэтому храним его как есть, без префикса.
      await ingestIncoming({
        ...sync,
        channel: "INSTAGRAM",
        externalId: m.chatId,
        contactName: m.contact?.name ?? m.chatId,
        contactHandle: m.contact?.username
          ? `@${m.contact.username.replace(/^@/, "")}`
          : undefined,
        text,
        externalMessageId: m.messageId,
        attachments: providerAttachment(m),
      });
    } else if (chatType === "whatsapp") {
      const phone = (m.contact?.phone ?? m.chatId).replace(/\D/g, "");
      await ingestIncoming({
        ...sync,
        channel: "WHATSAPP",
        externalId: phone,
        contactName: m.contact?.name ?? `+${phone}`,
        contactHandle: `+${phone}`,
        text,
        externalMessageId: m.messageId,
        attachments: providerAttachment(m),
      });
    } else {
      // Незнакомый транспорт: сохраняем как «другое», чтобы не потерять
      await ingestIncoming({
        ...sync,
        channel: "OTHER",
        externalId: `wz:${m.chatId}`,
        contactName: m.contact?.name ?? m.chatId,
        text,
        externalMessageId: m.messageId,
        attachments: providerAttachment(m),
      });
    }
    taken++;
  }
  return taken;
}
