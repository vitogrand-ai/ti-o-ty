/**
 * ИИ-дежурный: ответы клиентам вне рабочих часов (перенесено из VIVA RENT CRM).
 *
 * Зачем. Заявку выигрывает тот, кто ответил первым. Часть обращений приходит
 * вечером, когда администратора нет: к утру клиент уже выбрал другую
 * мастерскую. Кнопка ✨ в «Диалогах» эту дыру не закрывает — её жмёт человек.
 *
 * Границы, которые зашиты здесь намеренно:
 *  - дежурный работает ТОЛЬКО вне рабочих часов и только в разрешённых
 *    каналах; в рабочее время отвечает администратор, ИИ молчит;
 *  - ничего не оформляет и не подтверждает (промпт `DUTY_SYSTEM` в lib/assist);
 *  - отвечает только на текст: фото без текста оставляем человеку;
 *  - `unread` НЕ обнуляем — утром диалог обязан висеть непрочитанным;
 *  - каждое сообщение подписано автором `ИИ-дежурный`;
 *  - на тяжёлых темах (порча вещи, деньги, жалоба, отмена) молчит.
 *
 * Правила «отвечать или промолчать» — в `aiDutyRules.ts`, здесь только БД,
 * каналы и модель.
 */
import { CHANNEL_LABELS, type ChannelType, isOffHours } from "@crmbase/shared";
import { CONNECTORS } from "../connectors";
import { prisma } from "../db";
import { assistConfigured, draftReply } from "./assist";
import {
  AI_AUTHOR,
  type DutyMessage,
  dutyConfigured,
  dutyDecision,
  humanPause,
  isFirstDutyReply,
  mergeAiDuty,
  splitReply,
} from "./aiDutyRules";
import { log } from "./log";
import { businessReplyAvailability } from "./telegramBusiness";

/** Как часто проверяем, кому пора ответить. */
const CHECK_INTERVAL_MS = 60_000;
/** Сколько диалогов обрабатываем за один проход (потолок расхода за минуту). */
const BATCH = 5;
/** Старше этого входящее не трогаем: API мог лежать, отвечать на вчерашнее странно. */
const MAX_AGE_MS = 6 * 60 * 60_000;
/** Пауза после неудачи растёт с числом попыток, но не больше часа. */
const COOLDOWN_STEPS_MS = [5 * 60_000, 20 * 60_000, 60 * 60_000];
/** Потолок паузы после неудач подряд. */
const QUIET_MS = 60 * 60_000;

/**
 * Диалоги, по которым ответ не собрался или решено молчать, и до какого
 * момента их не трогаем. Без этого один «плохой» диалог перебирался бы каждую
 * минуту до утра. Держим в памяти: после перезапуска попытка повторится.
 */
const cooldown = new Map<string, number>();
const failures = new Map<string, number>();
/**
 * Диалоги, где решили промолчать, и время последнего сообщения на тот момент.
 * Пока клиент не написал снова, решение не изменится — модель не зовём.
 */
const skipped = new Map<string, number>();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function readAiDuty() {
  const row = await prisma.setting.findUnique({
    where: { key: "aiDuty" },
    select: { value: true },
  });
  return mergeAiDuty(row?.value);
}

/** Дежурство включено настройкой и не выключено окружением (AI_DUTY=0). */
export function dutyEnabled(cfg: ReturnType<typeof mergeAiDuty>): boolean {
  return process.env.AI_DUTY !== "0" && dutyConfigured(cfg);
}

function inCooldown(id: string, now: number): boolean {
  const until = cooldown.get(id);
  if (until === undefined) return false;
  if (until > now) return true;
  cooldown.delete(id);
  return false;
}

function noteFailure(id: string, now: number): void {
  const n = (failures.get(id) ?? 0) + 1;
  failures.set(id, n);
  const step =
    COOLDOWN_STEPS_MS[Math.min(n - 1, COOLDOWN_STEPS_MS.length - 1)] ??
    QUIET_MS;
  cooldown.set(id, now + step);
}

/** Один проход дежурства. Возвращает число отправленных ответов. */
export async function runDutyPass(now = new Date()): Promise<number> {
  const cfg = await readAiDuty();
  if (!dutyEnabled(cfg) || !isOffHours(now, cfg) || !assistConfigured())
    return 0;

  // Канал включён в настройках И у него есть ключи и отправка
  const channels = cfg.channels.filter((ch) => {
    const c = CONNECTORS[ch as ChannelType];
    return !!c?.send && c.isConfigured();
  }) as ChannelType[];
  if (channels.length === 0) return 0;

  const pending = await prisma.conversation.findMany({
    where: {
      channel: { in: channels },
      // Последнее слово за клиентом — значит, ответа ждут
      lastDirection: "IN",
      closed: false,
      // Партнёру, сотруднику и спаму ответ про чистку не нужен
      kind: { in: ["LEAD", "CLIENT"] },
      // Клиент просил не писать ему автоматически
      careOptOut: false,
      lastMessageAt: {
        lte: new Date(now.getTime() - cfg.delaySec * 1000),
        gte: new Date(now.getTime() - MAX_AGE_MS),
      },
    },
    orderBy: { lastMessageAt: "asc" },
    // С запасом: часть выборки может сидеть в паузе после неудачи
    take: BATCH * 4,
    select: {
      id: true,
      channel: true,
      clientId: true,
      externalId: true,
      tgBusinessConnId: true,
      lastMessageAt: true,
    },
  });

  let sent = 0;
  let handled = 0;
  for (const convo of pending) {
    if (handled >= BATCH) break;
    if (inCooldown(convo.id, now.getTime())) continue;
    if (skipped.get(convo.id) === convo.lastMessageAt.getTime()) continue;
    handled++;
    try {
      const res = await replyOnDuty(convo, cfg);
      if (res.sent) {
        sent++;
        failures.delete(convo.id);
      } else {
        // Решили молчать — до нового входящего решение не изменится
        skipped.set(convo.id, convo.lastMessageAt.getTime());
      }
    } catch (e) {
      noteFailure(convo.id, now.getTime());
      log("error", {
        event: "aiDuty",
        conversationId: convo.id,
        err: String(e),
      });
    }
  }
  return sent;
}

type DutyConvo = {
  id: string;
  channel: ChannelType;
  clientId: string | null;
  externalId: string;
  tgBusinessConnId: string | null;
};

/** Ответ по одному диалогу. `sent: false` — решили промолчать. */
async function replyOnDuty(
  convo: DutyConvo,
  cfg: ReturnType<typeof mergeAiDuty>,
): Promise<{ sent: boolean }> {
  const history = await prisma.message.findMany({
    where: { conversationId: convo.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      direction: true,
      text: true,
      author: true,
      createdAt: true,
    },
    // Режиму «первый ответ» хватает и этого: диалог из сотен сообщений не первый
    take: 200,
  });
  history.reverse();
  const lastIn = history.at(-1);

  const decision = dutyDecision(history as DutyMessage[], cfg);
  if (!decision.reply) {
    log("info", {
      event: "aiDutySkip",
      conversationId: convo.id,
      reason: decision.reason,
    });
    return { sent: false };
  }

  const connector = CONNECTORS[convo.channel];
  if (!connector?.send) return { sent: false };
  // Telegram для бизнеса принимает ответ только в окне после сообщения клиента
  if (convo.channel === "TELEGRAM" && convo.tgBusinessConnId) {
    const lastIncoming = [...history]
      .reverse()
      .find((m) => m.direction === "IN");
    if (!businessReplyAvailability(lastIncoming?.createdAt ?? null).allowed)
      return { sent: false };
  }

  // Приписка — только в первом ответе: одна фраза под каждой репликой
  // и есть главный признак робота
  const first = isFirstDutyReply(history as DutyMessage[]);
  const draft = await draftReply(convo.id, {
    duty: true,
    signature: first ? cfg.signature : "",
  });

  const parts = splitReply(draft);
  let sentAny = false;
  for (const [i, part] of parts.entries()) {
    // Живой человек не отвечает в ту же секунду
    await wait(humanPause(part));
    // Пока модель писала, мог ответить администратор или дописать клиент
    if (i === 0) {
      const latest = await prisma.message.findFirst({
        where: { conversationId: convo.id },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (latest?.id !== lastIn?.id) return { sent: false };
    }

    // Отправляем ДО записи в историю: утром в переписке не должно быть
    // ответа, которого клиент не получал
    const receipt = await connector.send(convo.externalId, part);
    const externalId = receipt?.externalId;
    const data = {
      conversationId: convo.id,
      direction: "OUT" as const,
      text: part,
      author: AI_AUTHOR,
      deliveryState: "SENT",
      externalId,
    };
    const msg = externalId
      ? await prisma.message.upsert({
          where: {
            conversationId_externalId: { conversationId: convo.id, externalId },
          },
          create: data,
          update: { author: AI_AUTHOR, deliveryState: "SENT" },
        })
      : await prisma.message.create({ data });
    sentAny = true;

    await prisma.conversation.update({
      where: { id: convo.id },
      data: {
        lastMessageAt: new Date(),
        lastMessageText: part,
        lastDirection: "OUT",
        // unread намеренно не трогаем: утром диалог должен быть в непрочитанных
      },
    });
    if (convo.clientId) {
      await prisma.interaction
        .create({
          data: {
            clientId: convo.clientId,
            type: "MESSAGE",
            text: `[${CHANNEL_LABELS[convo.channel]}] ${part}`,
            author: AI_AUTHOR,
          },
        })
        .catch(() => {});
    }
    log("info", {
      event: "aiDutyReply",
      conversationId: convo.id,
      channel: convo.channel,
      messageId: msg.id,
      reason: decision.reason,
    });
  }
  return { sent: sentAny };
}

/** Фоновый цикл: раз в минуту проверяем, кому пора ответить. */
export async function startAiDuty(): Promise<void> {
  log("info", { event: "aiDutyStart" });
  for (;;) {
    try {
      await runDutyPass();
    } catch (e) {
      log("error", { event: "aiDutyPass", err: String(e) });
    }
    await wait(CHECK_INTERVAL_MS);
  }
}
