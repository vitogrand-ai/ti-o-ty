import type { InboxWebhookInput } from "@crmbase/shared";

interface MaxMessage {
  channelId: string;
  chatId: string;
  messageId: string;
  text?: string;
  type?: string;
  contact?: { name?: string; phone?: string; username?: string };
}

/** Сохраняем канал вместе с чатом: один клиент может писать на разные номера. */
export function wazzupMaxIncoming(m: MaxMessage): InboxWebhookInput {
  if (!m.channelId || m.channelId.includes(":") || !m.chatId || !m.messageId)
    throw new Error(
      "Wazzup MAX: сообщение без идентификатора канала, чата или сообщения",
    );
  const phone = (m.contact?.phone ?? "").replace(/\D/g, "");
  return {
    channel: "MAX",
    externalId: `wz:${m.channelId}:${m.chatId}`,
    contactName: m.contact?.name ?? "Контакт MAX",
    contactHandle: phone
      ? `+${phone}`
      : m.contact?.username
        ? `@${m.contact.username.replace(/^@/, "")}`
        : undefined,
    text: m.text ?? `[${m.type ?? "вложение"}]`,
    externalMessageId: m.messageId,
  };
}

/** Ответ идёт через тот же рабочий номер, на который написал клиент. */
export function parseWazzupMaxTarget(externalId: string) {
  if (!externalId.startsWith("wz:")) return null;
  const match = /^wz:([^:]+):(.+)$/.exec(externalId);
  if (!match) throw new Error("Wazzup MAX: неверный идентификатор диалога");
  return { channelId: match[1], chatId: match[2] };
}
