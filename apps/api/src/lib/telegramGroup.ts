export function isTelegramGroup(chat: { id: number; type?: string }): boolean {
  return (
    chat.type === "group" ||
    chat.type === "supergroup" ||
    (!chat.type && chat.id < 0)
  );
}

/** Команда сообщает ID группы, но не меняет адрес отправки заказов. */
export function telegramGroupIdReply(
  chat: { id: number; type?: string },
  text: string,
  botUsername = "ti_o_ty_bot",
): string | null {
  if (!isTelegramGroup(chat) || !Number.isSafeInteger(chat.id) || chat.id >= 0)
    return null;
  const command = /^\s*\/chatid(?:@([a-z0-9_]+))?\s*$/i.exec(text);
  if (
    !command ||
    (command[1] && command[1].toLowerCase() !== botUsername.toLowerCase())
  )
    return null;
  return (
    "ID этой группы: " +
    chat.id +
    "\nУкажите его в CRM: Настройки → Компания → ID рабочей группы Telegram."
  );
}
