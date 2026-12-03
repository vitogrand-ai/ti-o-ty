/**
 * Омниканальный инбокс «Диалоги».
 *  - Публичные вебхуки приёма (без авторизации): /webhook — нормализованный
 *    формат из @crmbase/shared (inboxWebhookInput), /form — формы сайта,
 *    /wazzup, /avito, /max — провайдеры, /call — телефония.
 *  - Защищённые эндпоинты для оператора: список и счётчики, переписка, ответ,
 *    учёт лида, snooze, архив и уборка «мёртвых», привязка к клиенту.
 */
import {
  CHANNEL_LABELS,
  needsSource,
  hasCarePlaceholders,
  type ChannelType,
  inboxLeadInput,
  inboxLinkInput,
  inboxSendInput,
  inboxSnoozeInput,
  inboxWebhookInput,
  type LeadKind,
  type LeadStatus,
  normalizePhone,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { type AuthUser, requireAuth, requireStaff } from "../auth";
import { CONNECTORS, channelsStatus } from "../connectors";
import { checkMessengers } from "../connectors/monitor";
import { handleAvitoWebhook } from "../connectors/avito";
import { handleMaxUpdate } from "../connectors/max";
import { handleTelegramWebhook } from "../connectors/telegram";
import { handleWazzupWebhook } from "../connectors/wazzup";
import { prisma } from "../db";
import { scoreDialog } from "../lib/dialogQuality";
import {
  readCareSettings,
  scheduleCareConversation,
} from "../lib/customerCare";
import { ingestIncoming } from "../lib/inbox";
import { clampDeadDays, deadConversationWhere } from "../lib/inboxRules";
import { log } from "../lib/log";
import { serialize } from "../lib/serialize";
import { businessReplyAvailability } from "../lib/telegramBusiness";
import { checkWebhookSecret } from "../lib/webhookAuth";

export const inbox = new Hono();

// ─────────────────── Публичные вебхуки приёма (до requireAuth) ───────────────────
//
// Аутентификация fail-closed: без заданного в окружении секрета приём отклоняется.
// Это защищает от вброса поддельных сообщений.

/** Секрет вебхука из запроса: заголовок X-Webhook-Secret или ?secret= */
const secretFrom = (c: Context): string | null =>
  c.req.header("X-Webhook-Secret") ?? c.req.query("secret") ?? null;

/** Универсальный приём нормализованного сообщения от любого провайдера/агрегатора */
inbox.post("/webhook", async (c) => {
  if (!checkWebhookSecret(process.env.INBOX_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);
  const parsed = inboxWebhookInput.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success)
    return c.json(
      { error: "Ошибка валидации", issues: parsed.error.issues },
      400,
    );
  const { convo } = await ingestIncoming(parsed.data);
  return c.json({ ok: true, conversationId: convo.id }, 201);
});

/**
 * Заявка с формы сайта (Тильда и любые другие формы).
 * Тильда шлёт поля формы как application/x-www-form-urlencoded или JSON:
 * name/phone/email/message + произвольные поля. Собираем из них текст заявки,
 * а диалог заводим по телефону — тогда он сам склеится с карточкой клиента.
 */
inbox.post("/form", async (c) => {
  if (!checkWebhookSecret(process.env.INBOX_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);

  const ct = c.req.header("content-type") ?? "";
  // Тильда шлёт форму как urlencoded, интеграции — как JSON: принимаем оба
  const raw: Record<string, unknown> = ct.includes("application/json")
    ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
    : ((await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>);

  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const hit = Object.keys(raw).find(
        (rk) => rk.toLowerCase() === k.toLowerCase(),
      );
      const v = hit ? raw[hit] : undefined;
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };

  const name = pick("name", "имя", "fio", "client");
  const phone = pick("phone", "tel", "телефон");
  const email = pick("email", "почта", "mail");
  const message = pick("message", "comment", "текст", "вопрос", "descr");
  // Служебные поля Тильды в текст заявки не тащим
  const skip = new Set([
    "name",
    "имя",
    "fio",
    "client",
    "phone",
    "tel",
    "телефон",
    "email",
    "почта",
    "mail",
    "message",
    "comment",
    "текст",
    "вопрос",
    "descr",
    "formid",
    "formname",
    "tranid",
    "test",
  ]);
  const extras = Object.entries(raw)
    .filter(
      ([k, v]) =>
        !skip.has(k.toLowerCase()) && typeof v === "string" && v.trim(),
    )
    .map(([k, v]) => `${k}: ${String(v).trim()}`);

  if (!phone && !email && !message)
    return c.json({ error: "Пустая заявка" }, 400);

  const text = [
    "Заявка с сайта",
    name && `Имя: ${name}`,
    phone && `Телефон: ${phone}`,
    email && `Email: ${email}`,
    message && `Сообщение: ${message}`,
    ...extras,
  ]
    .filter(Boolean)
    .join("\n");

  const { convo } = await ingestIncoming({
    channel: "WEB",
    // Телефон делает заявку узнаваемой: диалог сам привяжется к клиенту
    externalId: phone || email || `form-${Date.now()}`,
    contactName: name || "Заявка с сайта",
    contactHandle: phone || email || undefined,
    text,
  });
  return c.json({ ok: true, conversationId: convo.id }, 201);
});

/** Входящие WhatsApp/Telegram от агрегатора Wazzup */
inbox.post("/wazzup", async (c) => {
  if (!checkWebhookSecret(process.env.INBOX_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json().catch(() => null);
  const taken = await handleWazzupWebhook(body);
  // Wazzup ждёт быстрый 200, иначе повторяет доставку
  return c.json({ ok: true, taken });
});

/** Входящие Telegram от Bot API (режим вебхука) */
inbox.post("/telegram", async (c) => {
  if (!checkWebhookSecret(process.env.INBOX_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json().catch(() => null);
  // Подтверждаем только сохранённое событие. При сбое провайдер повторит доставку.
  await handleTelegramWebhook(body);
  return c.json({ ok: true });
});

/** Авито Messenger — приём сообщений (подписка messenger/webhook) */
inbox.post("/avito", async (c) => {
  if (!checkWebhookSecret(process.env.INBOX_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json().catch(() => null);
  if (body)
    await handleAvitoWebhook(body).catch((err) =>
      log("error", { event: "avitoWebhookFailed", err: String(err) }),
    );
  return c.json({ ok: true });
});

/** MAX — приём апдейтов бота (если задан публичный вебхук вместо long-polling) */
inbox.post("/max", async (c) => {
  if (!checkWebhookSecret(process.env.INBOX_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json().catch(() => null);
  if (body) await handleMaxUpdate(body);
  return c.json({ ok: true });
});

/**
 * Телефония (звонки) — нормализованный вебхук. Провайдер (Mango/UIS/Zadarma/
 * Sipuni и т.п.) шлёт сюда событие звонка. Ожидаемые поля:
 * { phone, direction:"in|out", status?, durationSec?, recordingUrl?, name?, callId? }
 * Секрет отдельный (CALL_WEBHOOK_SECRET): он же признак «канал подключён».
 */
inbox.post("/call", async (c) => {
  if (!checkWebhookSecret(process.env.CALL_WEBHOOK_SECRET, secretFrom(c)))
    return c.json({ error: "forbidden" }, 403);
  const b = (await c.req.json().catch(() => null)) as {
    phone?: unknown;
    direction?: unknown;
    status?: unknown;
    durationSec?: unknown;
    recordingUrl?: unknown;
    name?: unknown;
    callId?: unknown;
  } | null;
  if (!b?.phone) return c.json({ error: "phone обязателен" }, 400);
  const dir = b.direction === "out" ? "Исходящий" : "Входящий";
  const status = b.status ? ` (${b.status})` : "";
  const dur = b.durationSec ? `, ${b.durationSec} сек` : "";
  const rec = b.recordingUrl ? `\nЗапись: ${b.recordingUrl}` : "";
  await ingestIncoming({
    channel: "CALL",
    externalId: String(b.phone).replace(/\D/g, "") || String(b.phone),
    contactName: b.name ? String(b.name) : `Звонок ${b.phone}`,
    contactHandle: String(b.phone),
    text: `${dir} звонок${status}${dur}${rec}`,
    externalMessageId: b.callId ? String(b.callId) : undefined,
  });
  return c.json({ ok: true });
});

// ─────────────────── Дальше — только для операторов ───────────────────

inbox.use("*", requireAuth, requireStaff);

/** Повторная проверка не отправляет сообщения клиентам. */
inbox.post("/channels/check", async (c) => {
  await checkMessengers();
  return c.json(channelsStatus());
});

/**
 * Статус каналов: подключён ли, как принимает входящие, можно ли отвечать,
 * сколько диалогов накоплено (для чипов-фильтров на странице «Диалоги»).
 */
inbox.get("/channels", async (c) => {
  const counts = await prisma.conversation.groupBy({
    by: ["channel"],
    _count: { _all: true },
  });
  const map = new Map(counts.map((x) => [x.channel, x._count._all]));
  return c.json(
    channelsStatus().map((ch) => ({
      ...ch,
      conversations: map.get(ch.channel) ?? 0,
    })),
  );
});

/** Суммарное число непрочитанных (для бейджа в меню) */
inbox.get("/unread-count", async (c) => {
  const agg = await prisma.conversation.aggregate({ _sum: { unread: true } });
  return c.json({ unread: agg._sum.unread ?? 0 });
});

/**
 * Список диалогов (по убыванию активности), опц. фильтры по каналу/типу/стадии.
 * По умолчанию архивные (closed) не отдаём: ?hidden=true — только архив,
 * ?hidden=all — всё вместе.
 */
inbox.get("/conversations", async (c) => {
  const channel = c.req.query("channel") as ChannelType | undefined;
  const kind = c.req.query("kind") as LeadKind | undefined;
  const leadStatus = c.req.query("status") as LeadStatus | undefined;
  const hidden = c.req.query("hidden");
  const hiddenWhere =
    hidden === "all"
      ? {}
      : hidden === "true"
        ? { closed: true }
        : { closed: false };
  const data = await prisma.conversation.findMany({
    where: {
      ...(channel ? { channel } : {}),
      ...(kind ? { kind } : {}),
      ...(leadStatus ? { leadStatus } : {}),
      ...hiddenWhere,
    },
    orderBy: { lastMessageAt: "desc" },
    include: {
      client: { select: { id: true, name: true, phone: true } },
      source: { select: { id: true, name: true, color: true } },
    },
    take: 500,
  });
  const due = await prisma.task.findMany({
    where: {
      done: false,
      dueDate: { lte: new Date() },
      OR: [
        { conversationId: { in: data.map((d) => d.id) } },
        {
          clientId: {
            in: data.flatMap((d) => (d.clientId ? [d.clientId] : [])),
          },
        },
      ],
    },
    select: { conversationId: true, clientId: true },
  });
  return c.json(
    serialize(
      data.map((d) => ({
        ...d,
        careDue: due.some(
          (t) =>
            t.conversationId === d.id ||
            (!!d.clientId && t.clientId === d.clientId),
        ),
      })),
    ),
  );
});

/** Переписка одного диалога + автооценка качества обработки */
inbox.get("/conversations/:id", async (c) => {
  const convo = await prisma.conversation.findUnique({
    where: { id: c.req.param("id") },
    include: {
      client: { select: { id: true, name: true, phone: true } },
      source: { select: { id: true, name: true, color: true } },
      messages: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!convo) return c.json({ error: "Диалог не найден" }, 404);
  // Оценка считается на лету по переписке, ничего не храним — она всегда
  // соответствует текущему состоянию диалога
  const quality = scoreDialog(convo.messages, {
    hasClient: !!convo.clientId,
    progressed: convo.leadStatus !== "NEW",
    closed: convo.closed,
  });
  const incoming = convo.messages.filter((m) => m.direction === "IN").at(-1);
  const sendAvailability =
    convo.channel === "TELEGRAM" && convo.tgBusinessConnId
      ? businessReplyAvailability(incoming?.createdAt ?? null)
      : { allowed: true, reason: null, expiresAt: null };
  return c.json({ ...serialize(convo), quality, sendAvailability });
});

/** Правка полей лида: тип контакта, стадия, сумма заявки, причина отказа, источник */
inbox.post(
  "/conversations/:id/lead",
  zValidator("json", inboxLeadInput),
  async (c) => {
    const id = c.req.param("id");
    const v = c.req.valid("json");
    const convo = await prisma.conversation.findUnique({ where: { id } });
    if (!convo) return c.json({ error: "Диалог не найден" }, 404);

    const targetKind = v.kind ?? convo.kind;
    if (
      ["LEAD", "CLIENT", "OTHER"].includes(targetKind) &&
      needsSource(
        v.leadStatus ?? convo.leadStatus,
        v.sourceId !== undefined ? v.sourceId : convo.sourceId,
      )
    )
      return c.json(
        { error: "Перед успехом или отказом заполните источник клиента" },
        409,
      );
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.conversation.findUniqueOrThrow({
        where: { id },
      });
      if (
        ["LEAD", "CLIENT", "OTHER"].includes(v.kind ?? current.kind) &&
        needsSource(
          v.leadStatus ?? current.leadStatus,
          v.sourceId !== undefined ? v.sourceId : current.sourceId,
        )
      )
        throw new HTTPException(409, {
          res: Response.json(
            { error: "Перед успехом или отказом заполните источник клиента" },
            { status: 409 },
          ),
        });
      return tx.conversation.update({
        where: { id },
        data: {
          ...(v.kind !== undefined ? { kind: v.kind } : {}),
          ...(v.leadStatus !== undefined ? { leadStatus: v.leadStatus } : {}),
          // null/число — задаём, undefined — не трогаем
          ...(v.expectedAmount !== undefined
            ? { expectedAmount: v.expectedAmount }
            : {}),
          ...(v.lostReason !== undefined
            ? { lostReason: v.lostReason || null }
            : {}),
          ...(v.sourceId !== undefined ? { sourceId: v.sourceId || null } : {}),
        },
        include: {
          client: { select: { id: true, name: true, phone: true } },
          source: { select: { id: true, name: true, color: true } },
        },
      });
    });
    if (
      updated.leadStatus !== convo.leadStatus ||
      updated.lostReason !== convo.lostReason ||
      updated.kind !== convo.kind
    ) {
      try {
        await scheduleCareConversation(id);
      } catch (err) {
        log("error", { event: "careConversationFailed", err: String(err) });
      }
    }
    return c.json(serialize(updated));
  },
);

/**
 * Переименовать контакт в диалоге.
 * Каналы приносят имя из профиля («Певец Кантри»), и оно не совпадает с тем,
 * под кем человек записан у нас. Ручное имя перебивает имя из канала и
 * держится, пока его снова не поменяют (ingestIncoming его не затирает).
 */
inbox.post("/conversations/:id/rename", async (c) => {
  const id = c.req.param("id");
  const body = await c.req
    .json<{ name?: string }>()
    .catch(() => ({}) as { name?: string });
  const name = (body.name ?? "").trim().slice(0, 120);
  const convo = await prisma.conversation.findUnique({ where: { id } });
  if (!convo) return c.json({ error: "Диалог не найден" }, 404);
  const updated = await prisma.conversation.update({
    where: { id },
    // Пустое имя — вернуться к тому, что придёт из канала
    data: { contactName: name || null },
    include: {
      client: { select: { id: true, name: true, phone: true } },
      source: { select: { id: true, name: true, color: true } },
    },
  });
  return c.json(serialize(updated));
});

/** Отметить диалог прочитанным */
inbox.post("/conversations/:id/read", async (c) => {
  await prisma.conversation.update({
    where: { id: c.req.param("id") },
    data: { unread: 0 },
  });
  return c.json({ ok: true });
});

/**
 * Снять все непрочитанные разом. Опц. ?channel= — только по одному каналу
 * (чтобы «прочитать всё в Авито» не гасило Telegram).
 */
inbox.post("/conversations/read-all", async (c) => {
  const channel = c.req.query("channel") as ChannelType | undefined;
  const res = await prisma.conversation.updateMany({
    where: { unread: { gt: 0 }, ...(channel ? { channel } : {}) },
    data: { unread: 0 },
  });
  return c.json({ ok: true, updated: res.count });
});

/**
 * Диалоги, по клиентам которых стоит незакрытая задача с будущим сроком.
 * Такие молчат не потому, что заброшены: менеджер уже договорился вернуться
 * позже и поставил напоминание — уборке их не отдаём.
 */
async function conversationIdsWithPendingTasks(): Promise<string[]> {
  const tasks = await prisma.task.findMany({
    where: {
      done: false,
      dueDate: { gt: new Date() },
      clientId: { not: null },
    },
    select: { clientId: true },
  });
  const clientIds = [...new Set(tasks.map((t) => t.clientId as string))];
  if (clientIds.length === 0) return [];
  const convos = await prisma.conversation.findMany({
    where: { clientId: { in: clientIds } },
    select: { id: true },
  });
  return convos.map((c) => c.id);
}

/** Сколько диалогов подпадёт под уборку (показываем до подтверждения) */
inbox.get("/dead-count", async (c) => {
  const days = clampDeadDays(c.req.query("days"));
  const protectedIds = await conversationIdsWithPendingTasks();
  const where = {
    ...deadConversationWhere(days),
    ...(protectedIds.length ? { id: { notIn: protectedIds } } : {}),
  };
  const [count, unread, snoozed] = await Promise.all([
    prisma.conversation.count({ where }),
    prisma.conversation.aggregate({ where, _sum: { unread: true } }),
    // Сколько диалогов уборка не тронет из-за договорённостей — менеджеру
    // важно видеть, что они не потеряются
    prisma.conversation.count({
      where: { closed: false, snoozeUntil: { gt: new Date() } },
    }),
  ]);
  return c.json({
    days,
    count,
    unread: unread._sum.unread ?? 0,
    snoozed,
    withTasks: protectedIds.length,
  });
});

/** Убрать «мёртвые» диалоги в архив и снять с них «без ответа» */
inbox.post("/conversations/archive-dead", async (c) => {
  const body = await c.req
    .json<{ days?: number }>()
    .catch(() => ({}) as { days?: number });
  const days = clampDeadDays(body.days);
  const protectedIds = await conversationIdsWithPendingTasks();
  const res = await prisma.conversation.updateMany({
    where: {
      ...deadConversationWhere(days),
      ...(protectedIds.length ? { id: { notIn: protectedIds } } : {}),
    },
    data: { closed: true, unread: 0 },
  });
  return c.json({ ok: true, updated: res.count, days });
});

/** Отложить диалог до даты (или снять отсрочку, прислав null). */
inbox.post(
  "/conversations/:id/snooze",
  zValidator("json", inboxSnoozeInput),
  async (c) => {
    const i = c.req.valid("json");
    const id = c.req.param("id");
    const cfg = await readCareSettings();
    const updated = await prisma.$transaction(async (tx) => {
      const convo = await tx.conversation.update({
        where: { id },
        data: {
          snoozeUntil: i.snoozeUntil,
          snoozeNote: i.snoozeUntil ? i.snoozeNote || null : null,
        },
      });
      await tx.task.updateMany({
        where: { careKey: `snooze:${id}` },
        data: { done: true },
      });
      if (i.snoozeUntil)
        await tx.task.upsert({
          where: { careKey: `snooze:${id}` },
          create: {
            careKey: `snooze:${id}`,
            conversationId: id,
            clientId: convo.clientId,
            assigneeId: cfg.administratorId || null,
            title: `Связаться: ${i.snoozeNote || "клиент попросил напомнить"}`,
            dueDate: i.snoozeUntil,
          },
          update: {
            done: false,
            title: `Связаться: ${i.snoozeNote || "клиент попросил напомнить"}`,
            dueDate: i.snoozeUntil,
          },
        });
      return convo;
    });
    return c.json(serialize(updated));
  },
);

/**
 * Скрыть диалог из инбокса (архив) или вернуть обратно. Переписка не
 * удаляется: история нужна аналитике, а клиент, написав снова, автоматически
 * достаёт диалог из архива (см. lib/inbox.ts).
 */
inbox.post("/conversations/:id/hide", async (c) => {
  const id = c.req.param("id");
  const body = await c.req
    .json<{ hidden?: boolean }>()
    .catch(() => ({}) as { hidden?: boolean });
  const hidden = body.hidden !== false;
  const convo = await prisma.conversation.findUnique({ where: { id } });
  if (!convo) return c.json({ error: "Диалог не найден" }, 404);
  await prisma.conversation.update({
    where: { id },
    // Скрываем «обработанным»: непрочитанные снимаем, иначе бейдж висит в архиве
    data: { closed: hidden, ...(hidden ? { unread: 0 } : {}) },
  });
  return c.json({ ok: true, hidden });
});

/**
 * Ответ оператора. Пытается доставить через коннектор канала; если канал не
 * подключён или провайдер ответил ошибкой — сообщение всё равно остаётся в
 * истории CRM, а оператор видит причину.
 */
inbox.post(
  "/conversations/:id/send",
  zValidator("json", inboxSendInput),
  async (c) => {
    const id = c.req.param("id");
    const { text } = c.req.valid("json");
    if (hasCarePlaceholders(text))
      return c.json(
        {
          error:
            "Заполните все поля в квадратных и фигурных скобках перед отправкой",
        },
        400,
      );
    const user = c.get("user") as AuthUser | undefined;
    const convo = await prisma.conversation.findUnique({ where: { id } });
    if (!convo) return c.json({ error: "Диалог не найден" }, 404);

    const connector = CONNECTORS[convo.channel];
    if (convo.channel === "TELEGRAM" && convo.tgBusinessConnId) {
      const incoming = await prisma.message.findFirst({
        where: { conversationId: id, direction: "IN" },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      const availability = businessReplyAvailability(
        incoming?.createdAt ?? null,
      );
      if (!availability.allowed)
        return c.json(
          { error: availability.reason, sendAvailability: availability },
          409,
        );
    }
    let delivered = false;
    let externalId: string | undefined;
    let note: string | undefined;

    if (!connector?.send) {
      note = `В канал «${CHANNEL_LABELS[convo.channel]}» отвечать нельзя — сообщение сохранено в истории.`;
    } else if (!connector.isConfigured()) {
      note = `Канал «${CHANNEL_LABELS[convo.channel]}» не подключён — заполните ключи в настройках.`;
    } else {
      try {
        const receipt = await connector.send(convo.externalId, text);
        externalId = receipt?.externalId;
        delivered = true;
      } catch (err) {
        note = `Не удалось отправить: ${err instanceof Error ? err.message : String(err)}`;
        log("error", {
          event: "outboundFailed",
          channel: convo.channel,
          err: String(err),
        });
      }
    }

    const messageData = {
      conversationId: id,
      direction: "OUT" as const,
      text,
      author: user?.name ?? null,
      deliveryState: delivered ? "SENT" : "FAILED",
      externalId,
    };
    const msg = externalId
      ? await prisma.message.upsert({
          where: {
            conversationId_externalId: { conversationId: id, externalId },
          },
          create: messageData,
          update: {
            author: messageData.author,
            deliveryState: messageData.deliveryState,
          },
        })
      : await prisma.message.create({ data: messageData });
    await prisma.conversation.update({
      where: { id },
      data: {
        lastMessageAt: new Date(),
        lastMessageText: text,
        lastDirection: "OUT",
        unread: 0,
      },
    });

    // Дублируем в ленту общения клиента, если диалог привязан
    if (convo.clientId) {
      await prisma.interaction
        .create({
          data: {
            clientId: convo.clientId,
            type: "MESSAGE",
            text: `[${CHANNEL_LABELS[convo.channel]}] ${text}`,
            author: user?.name ?? null,
          },
        })
        .catch(() => {});
    }

    return c.json({ message: serialize(msg), delivered, note });
  },
);

/**
 * Привязать диалог к клиенту: существующему (clientId), новому из контакта
 * (createClient) или отвязать (пустое тело).
 */
inbox.post(
  "/conversations/:id/link",
  zValidator("json", inboxLinkInput),
  async (c) => {
    const id = c.req.param("id");
    const { clientId, createClient } = c.req.valid("json");
    const convo = await prisma.conversation.findUnique({ where: { id } });
    if (!convo) return c.json({ error: "Диалог не найден" }, 404);

    let finalClientId = clientId ?? null;
    if (createClient && !finalClientId) {
      const handle = convo.contactHandle ?? "";
      const isPhone = /^\+?[\d\s\-()]{7,}$/.test(handle);
      const isEmail = handle.includes("@") && handle.includes(".");
      const client = await prisma.client.create({
        data: {
          name: convo.contactName ?? (handle || "Новый контакт"),
          phone: isPhone ? handle : null,
          // Канонический номер — иначе следующий диалог с этого телефона
          // не привяжется к карточке автоматически
          phoneNorm: isPhone ? normalizePhone(handle) : null,
          email: isEmail ? handle : null,
          notes: [
            `Создан из диалога «${CHANNEL_LABELS[convo.channel]}»`,
            !isPhone && !isEmail && handle ? `Контакт в канале: ${handle}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      });
      finalClientId = client.id;
    }

    const updated = await prisma.conversation.update({
      where: { id },
      data: { clientId: finalClientId },
      include: { client: { select: { id: true, name: true, phone: true } } },
    });
    return c.json(serialize(updated));
  },
);
