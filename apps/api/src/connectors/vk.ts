/**
 * ВКонтакте — переписка сообщества.
 *
 * Приём: у выданного ключа сообщества есть права на сообщения, но нет
 * «Управления», поэтому Bots Long Poll и Callback API недоступны — забираем
 * новые сообщения опросом messages.getConversations. Если позже ключ
 * перевыпустят с правом «Управление», сюда можно добавить Long Poll.
 * Отправка — messages.send.
 *
 * ENV:
 *   VK_GROUP_TOKEN — ключ доступа сообщества (право «Сообщения»)
 *   VK_GROUP_ID    — числовой id сообщества (определяется автоматически)
 *   VK_POLL_SEC    — период опроса в секундах (по умолчанию 20)
 */
import { ingestIncoming } from "../lib/inbox";
import { prisma } from "../db";
import { log } from "../lib/log";

const API = "https://api.vk.com/method";
const V = "5.199";

export const vkConfigured = () => !!process.env.VK_GROUP_TOKEN;

async function vkCall<T = any>(
  method: string,
  params: Record<string, string> = {},
): Promise<T> {
  const token = process.env.VK_GROUP_TOKEN;
  if (!token) throw new Error("ВКонтакте не настроен (VK_GROUP_TOKEN)");

  const body = new URLSearchParams({ ...params, access_token: token, v: V });
  const res = await fetch(`${API}/${method}`, { method: "POST", body });
  const data = (await res.json()) as {
    response?: T;
    error?: { error_msg: string };
  };
  if (data.error) throw new Error(`VK ${method}: ${data.error.error_msg}`);
  return data.response as T;
}

/** id сообщества — спрашиваем один раз и запоминаем. */
let groupId: string | null = null;
async function resolveGroupId(): Promise<string> {
  if (groupId) return groupId;
  const fromEnv = process.env.VK_GROUP_ID;
  if (fromEnv) {
    groupId = fromEnv;
    return groupId;
  }
  const r = await vkCall<any>("groups.getById");
  const g = r?.groups?.[0] ?? r?.[0];
  groupId = String(g?.id ?? "");
  return groupId;
}

/** Ответ клиенту во ВКонтакте. */
export async function sendVk(peerId: string, text: string) {
  const sent = await vkCall<number>("messages.send", {
    peer_id: peerId,
    message: text,
    random_id: String(Date.now() % 2147483647),
  });
  return { externalId: String(sent) };
}

// Имена пользователей кэшируем: id → «Имя Фамилия»
const names = new Map<string, string>();

async function resolveName(userId: string): Promise<string> {
  if (names.has(userId)) return names.get(userId) as string;
  try {
    const r = await vkCall<any>("users.get", { user_ids: userId });
    const u = r?.[0];
    const name =
      [u?.first_name, u?.last_name].filter(Boolean).join(" ") ||
      `ВКонтакте · id${userId}`;
    names.set(userId, name);
    return name;
  } catch {
    return `ВКонтакте · id${userId}`;
  }
}

/**
 * Вложения сообщения ВКонтакте → наш формат.
 *
 * Раньше фото клиента до CRM не доезжали: в диалог писалось «[вложение]», и
 * менеджер шёл смотреть переписку во ВКонтакте (доработка 6, п. 1). Теперь
 * из вложения достаём прямую ссылку: у фото — самый крупный размер, у
 * документов и голосовых — ссылку на файл.
 */
function vkAttachments(
  msg: any,
): { kind: "image" | "file"; url: string; name?: string }[] {
  const out: { kind: "image" | "file"; url: string; name?: string }[] = [];
  for (const att of msg?.attachments ?? []) {
    if (att?.type === "photo") {
      const sizes: any[] = att.photo?.sizes ?? [];
      // Самый большой размер: на фото пятна и потёртости иначе не разглядеть
      const best = sizes.reduce(
        (acc: any, s: any) => ((s?.width ?? 0) > (acc?.width ?? 0) ? s : acc),
        sizes[0],
      );
      if (best?.url) out.push({ kind: "image", url: best.url, name: "фото" });
    } else if (att?.type === "doc" && att.doc?.url) {
      out.push({
        kind: "file",
        url: att.doc.url,
        name: att.doc.title ?? "файл",
      });
    } else if (att?.type === "audio_message" && att.audio_message?.link_mp3) {
      out.push({
        kind: "file",
        url: att.audio_message.link_mp3,
        name: "голосовое сообщение",
      });
    }
  }
  return out;
}

/** Текст сообщения для ленты: пустой у «только вложений» — подписываем сами. */
function vkText(msg: any, files: { kind: string }[]): string {
  if (msg?.text) return msg.text;
  if (files.length === 0) return "";
  return files.every((f) => f.kind === "image")
    ? files.length > 1
      ? `[${files.length} фото]`
      : "[фото]"
    : "[вложение]";
}

/**
 * Один проход опроса: забираем обе стороны переписки, включая ответы
 * из приложения ВКонтакте. Берём историю, а не только
 * last_message: между опросами клиент успевает прислать текст и следом фото —
 * при чтении одного last_message фото терялось. Дубли отсекает
 * ingestIncoming по id сообщения.
 */
const HISTORY_DEPTH = 10;

export async function pollVkOnce(): Promise<number> {
  const group_id = await resolveGroupId();
  const data = await vkCall<any>("messages.getConversations", {
    group_id,
    filter: "all",
    count: "50",
    extended: "1",
  });

  const items: any[] = data?.items ?? [];
  let taken = 0;

  for (const item of items) {
    const last = item?.last_message;
    const peerId = String(last?.peer_id ?? item?.conversation?.peer?.id ?? "");
    if (!peerId) continue;
    // Не превращаем давние беседы, которых нет в CRM, в новые заявки.
    if (last?.date && last.date * 1000 < Date.now() - 7 * 86400000) {
      const known = await prisma.conversation.findUnique({
        where: { channel_externalId: { channel: "VK", externalId: peerId } },
        select: { id: true },
      });
      if (!known) continue;
    }

    // История беседы: последние сообщения в хронологическом порядке
    let history: any[] = [];
    try {
      const h = await vkCall<any>("messages.getHistory", {
        group_id,
        peer_id: peerId,
        count: String(HISTORY_DEPTH),
        rev: "0",
      });
      history = (h?.items ?? []).slice().reverse();
    } catch {
      // Нет прав на историю — работаем по последнему сообщению, как раньше
      history = last ? [last] : [];
    }

    for (const msg of history) {
      if (!msg) continue;

      const direction = msg.out ? "OUT" : "IN";
      // Автор исходящего — сообщество; контакт всегда остаётся клиентом.
      const fromId =
        direction === "OUT" ? peerId : String(msg.from_id ?? peerId);
      const files = vkAttachments(msg);
      const text = vkText(msg, files);
      if (!text && files.length === 0) continue;

      await ingestIncoming({
        channel: "VK",
        externalId: peerId,
        contactName: await resolveName(fromId),
        contactHandle: `vk.com/id${fromId}`,
        text,
        attachments: files,
        externalMessageId: String(msg.id),
        direction,
        sentAt:
          typeof msg.date === "number" ? new Date(msg.date * 1000) : undefined,
      });
      taken++;
    }
  }
  return taken;
}

/** Периодический опрос переписки сообщества. */
export function startVkPolling(): void {
  if (!vkConfigured()) return;

  const period = Math.max(10, Number(process.env.VK_POLL_SEC) || 20) * 1000;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await pollVkOnce();
    } catch (err) {
      // Сетевой сбой или истёкший ключ — сообщаем и ждём следующего круга
      log("error", { event: "vkPollFailed", err: String(err) });
    } finally {
      running = false;
    }
  };

  void tick();
  setInterval(() => void tick(), period).unref?.();
  log("info", { event: "vkPollingStarted", periodSec: period / 1000 });
}
