/**
 * Авито — Messenger API.
 * Док: https://developers.avito.ru/api-catalog/messenger/documentation
 *
 * Приём — опросом списка чатов (вебхук messenger/webhook можно добавить позже,
 * когда появится постоянный публичный адрес): дочитываем хвост каждого чата
 * после последнего знакомого сообщения, включая ответы менеджера из приложения
 * Авито — они падают в историю направлением OUT. Дубли отсекаются по id.
 *
 * ENV:
 *   AVITO_CLIENT_ID      — client_id приложения Авито
 *   AVITO_CLIENT_SECRET  — client_secret
 *   AVITO_USER_ID        — числовой ID аккаунта (профиля) Авито
 *   AVITO_POLL_SEC       — период опроса, сек (по умолчанию 20, минимум 10)
 */
import { ingestIncoming, messageExistsByExternalId } from "../lib/inbox";
import { log } from "../lib/log";

const API = "https://api.avito.ru";
let tokenCache: { token: string; exp: number } | null = null;

export const avitoConfigured = () =>
  !!(
    process.env.AVITO_CLIENT_ID &&
    process.env.AVITO_CLIENT_SECRET &&
    process.env.AVITO_USER_ID
  );

/** OAuth client_credentials с кэшированием токена */
async function getToken(): Promise<string> {
  if (tokenCache && tokenCache.exp > Date.now() + 5000) return tokenCache.token;
  const id = process.env.AVITO_CLIENT_ID;
  const secret = process.env.AVITO_CLIENT_SECRET;
  if (!id || !secret)
    throw new Error(
      "Авито не настроен (AVITO_CLIENT_ID / AVITO_CLIENT_SECRET)",
    );

  const res = await fetch(`${API}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: id,
      client_secret: secret,
    }),
  });
  if (!res.ok) throw new Error(`Avito token ${res.status}`);
  const data = (await res.json()) as {
    access_token: string;
    expires_in?: number;
  };
  tokenCache = {
    token: data.access_token,
    exp: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  return tokenCache.token;
}

/** Отправка сообщения в чат Авито */
export async function sendAvito(chatId: string, text: string) {
  const userId = process.env.AVITO_USER_ID;
  if (!userId) throw new Error("Авито не настроен (AVITO_USER_ID)");
  const token = await getToken();
  const res = await fetch(
    `${API}/messenger/v1/accounts/${userId}/chats/${chatId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: { text }, type: "text" }),
    },
  );
  if (!res.ok)
    throw new Error(
      `Avito API ${res.status}: ${await res.text().catch(() => "")}`,
    );
  const sent = (await res.json()) as { id?: string };
  return { externalId: sent.id };
}

/** Разбор вебхука Авито (подписка messenger/webhook) — на будущее */
export async function handleAvitoWebhook(body: unknown): Promise<void> {
  const b = body as {
    payload?: { value?: Record<string, unknown> };
    value?: Record<string, unknown>;
  };
  const v = (b?.payload?.value ?? b?.value) as
    | {
        chat_id?: unknown;
        author_id?: unknown;
        id?: unknown;
        content?: { text?: unknown };
      }
    | undefined;
  if (!v?.chat_id) return;
  const isOut =
    !!process.env.AVITO_USER_ID &&
    String(v.author_id) === process.env.AVITO_USER_ID;
  const text =
    typeof v.content?.text === "string" ? v.content.text : "[вложение]";
  await ingestIncoming({
    channel: "AVITO",
    externalId: String(v.chat_id),
    contactName: !isOut && v.author_id ? `Авито · ${v.author_id}` : undefined,
    contactHandle: "Авито",
    text,
    externalMessageId: v.id ? String(v.id) : undefined,
    direction: isOut ? "OUT" : "IN",
  });
}

/** Имя собеседника из чата (участник, кроме нашего аккаунта) */
function chatPeerName(chat: any, selfId: string): string {
  const peer = (chat.users ?? []).find((u: any) => String(u.id) !== selfId);
  return peer?.name || "Покупатель Авито";
}

/** Текст сообщения Авито: у нетекстовых типов — короткая метка. */
function avitoText(m: any): string {
  if (m.content?.text) return String(m.content.text);
  switch (m.type) {
    case "image":
      return "📷 Фото";
    case "link":
      return m.content?.link?.url ? String(m.content.link.url) : "🔗 Ссылка";
    case "item":
      return m.content?.item?.title
        ? `📦 ${m.content.item.title}`
        : "📦 Объявление";
    case "call":
      return "📞 Звонок";
    case "location":
      return "📍 Локация";
    case "voice":
      return "🎤 Голосовое";
    default:
      return "📎 Вложение";
  }
}

/** Сколько последних сообщений подтягиваем из чата, о котором ещё ничего не знаем. */
const MAX_NEW_CHAT_TAIL = 5;

/**
 * Новые сообщения одного чата — и входящие, и наши ответы из приложения Авито.
 * Из истории берём хвост после последнего уже сохранённого сообщения; для
 * незнакомого чата ограничиваемся несколькими последними, чтобы не втягивать
 * всю переписку и не поднимать старые диалоги наверх списка.
 */
async function pollAvitoChat(
  chat: any,
  userId: string,
  token: string,
): Promise<void> {
  const res = await fetch(
    `${API}/messenger/v3/accounts/${userId}/chats/${chat.id}/messages/?limit=30`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`messages ${res.status}`);
  const data: any = await res.json();
  const list: any[] = Array.isArray(data) ? data : (data.messages ?? []);
  // Авито отдаёт от новых к старым — идём по возрастанию времени
  const asc = [...list].sort((a, b) => (a.created ?? 0) - (b.created ?? 0));

  // Ищем последнее знакомое сообщение: всё, что после него, — новое
  let startFrom = -1;
  for (let i = asc.length - 1; i >= 0; i--) {
    if (await messageExistsByExternalId(String(asc[i].id))) {
      startFrom = i;
      break;
    }
  }
  const fresh =
    startFrom >= 0 ? asc.slice(startFrom + 1) : asc.slice(-MAX_NEW_CHAT_TAIL);

  for (const m of fresh) {
    if (!m?.id) continue;
    const isOut =
      m.direction === "out" || String(m.author_id) === String(userId);
    await ingestIncoming({
      channel: "AVITO",
      externalId: String(chat.id),
      contactName: chatPeerName(chat, userId),
      contactHandle: "Авито",
      text: avitoText(m),
      externalMessageId: String(m.id),
      direction: isOut ? "OUT" : "IN",
    });
  }
}

/** Один проход опроса: чаты, где последнее сообщение нам незнакомо. */
async function pollOnce(): Promise<void> {
  const userId = process.env.AVITO_USER_ID;
  if (!userId) return;
  const token = await getToken();
  const res = await fetch(
    `${API}/messenger/v2/accounts/${userId}/chats?limit=50`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`chats ${res.status}`);
  const data: any = await res.json();
  for (const chat of data.chats ?? []) {
    const lm = chat.last_message;
    if (!lm?.id) continue;
    // Последнее сообщение чата уже у нас — значит новых нет
    if (await messageExistsByExternalId(String(lm.id))) continue;
    try {
      await pollAvitoChat(chat, userId, token);
    } catch (err) {
      log("error", {
        event: "avitoChatPollFailed",
        chatId: String(chat.id),
        err: String(err),
      });
    }
  }
}

/** Периодический опрос мессенджера Авито. */
export function startAvitoPolling(): void {
  if (!avitoConfigured()) return;

  const period = Math.max(10, Number(process.env.AVITO_POLL_SEC) || 20) * 1000;
  let running = false; // проход может затянуться — не запускаем второй поверх
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await pollOnce();
    } catch (err) {
      log("error", { event: "avitoPollFailed", err: String(err) });
    } finally {
      running = false;
    }
  };

  void tick();
  setInterval(() => void tick(), period).unref?.();
  log("info", { event: "avitoPollingStarted", periodSec: period / 1000 });
}
