/**
 * Автоуведомления клиенту (доработка 7, п. 1) — работа с базой и отправка.
 *
 * Правила выбора канала и сборки текста лежат в `notifyRules.ts` без prisma и
 * покрыты юнит-тестами. Здесь — чтение заказа, защита от повторов через
 * журнал `NotifyLog` и вызов коннектора.
 *
 * Три уровня «выключено», и все они по умолчанию закрыты:
 *   1) флаг модуля `features.notify` — есть ли функция вообще;
 *   2) `Setting['notify'].enabled` — рубильник владельца «слать сейчас»;
 *   3) галочка у каждого события — какие именно письма разрешены.
 */
import {
  type NotifyEventCode,
  type NotifySettings,
  NOTIFY_DEFAULTS,
  CARE_LEGACY_EVENTS,
  SETTING_KEYS,
  dealAmount,
  notifySettings,
  paidTotal,
} from "@crmbase/shared";
import { CONNECTORS } from "../connectors";
import { sendSms, smsPhone } from "../connectors/sms";
import { prisma } from "../db";
import { isFeatureOn } from "./features";
import { log } from "./log";
import {
  buildNotifyText,
  canSendNow,
  notifyVars,
  pickChannel,
} from "./notifyRules";
import { readCompany } from "./settings";
import { readCareSettings } from "./customerCare";
import { newPortalToken } from "./portal";

/** Настройки автоуведомлений с умолчаниями (настройки может не быть вовсе). */
export async function getNotifySettings(): Promise<NotifySettings> {
  const row = await prisma.setting.findUnique({
    where: { key: SETTING_KEYS.notify },
    select: { value: true },
  });
  const parsed = notifySettings.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : NOTIFY_DEFAULTS;
}

/** Публичный адрес CRM для ссылки на страницу заказа. */
function publicUrl(): string {
  return (
    process.env.PUBLIC_CRM_URL ??
    process.env.PUBLIC_API_URL ??
    ""
  ).trim();
}

export type NotifyOutcome =
  | { status: "SENT"; logId: string }
  | { status: "PENDING"; logId: string; reason: string }
  | { status: "FAILED"; logId: string; reason: string }
  | { status: "SKIPPED"; reason: string; logId?: string };

/**
 * Отправка уведомления по заказу.
 *
 * `dedupKey` разводит повторы одного события: для смены этапа это id этапа,
 * для ручной отправки — момент времени. Уникальный индекс
 * (заказ, событие, ключ) не даст отправить одно и то же дважды даже при
 * перезапуске API или возврате заказа на этап назад.
 */
export async function notifyDeal(params: {
  dealId: string;
  event: NotifyEventCode;
  dedupKey?: string;
  /** Отправка кнопкой из карточки: игнорирует тихие часы и галочку события */
  manual?: boolean;
  author?: string;
}): Promise<NotifyOutcome> {
  const { dealId, event, manual = false, author } = params;
  const dedupKey = params.dedupKey ?? (manual ? `manual:${Date.now()}` : "");

  if (!(await isFeatureOn("notify"))) {
    return { status: "SKIPPED", reason: "Модуль уведомлений выключен" };
  }

  const settings = await getNotifySettings();
  if (!settings.enabled && !manual) {
    return { status: "SKIPPED", reason: "Уведомления приостановлены" };
  }
  const careEvent = Object.entries(CARE_LEGACY_EVENTS).find(
    ([, legacy]) => legacy === event,
  )?.[0];
  if (
    !manual &&
    careEvent &&
    (await prisma.careJob.findFirst({
      where: {
        key: `${dealId}:${careEvent}`,
        status: { in: ["PENDING", "PROCESSING", "SENT", "FAILED"] },
      },
      select: { id: true },
    }))
  ) {
    return {
      status: "SKIPPED",
      reason: "Событие уже обслуживает система заботы; проверьте её журнал",
    };
  }

  if (event === "ORDER_ACCEPTED") {
    await prisma.deal.updateMany({
      where: { id: dealId, publicToken: null },
      data: { publicToken: newPortalToken() },
    });
  }
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true,
      number: true,
      amount: true,
      discount: true,
      itemName: true,
      readyAt: true,
      publicToken: true,
      clientId: true,
      items: { select: { lineTotal: true } },
      payments: { select: { amount: true } },
      client: {
        select: {
          id: true,
          careOptOut: true,
          name: true,
          phone: true,
          conversations: {
            select: { channel: true, externalId: true, lastMessageAt: true },
            orderBy: { lastMessageAt: "desc" },
            take: 20,
          },
        },
      },
    },
  });
  if (!deal) return { status: "SKIPPED", reason: "Заказ не найден" };
  if (deal.client.careOptOut && !manual)
    return {
      status: "SKIPPED",
      reason: "Клиент отказался от автоматических сообщений",
    };

  // Резервируем запись журнала: конфликт уникального ключа = уже отправляли
  let logRow: { id: string };
  try {
    logRow = await prisma.notifyLog.create({
      data: {
        dealId: deal.id,
        clientId: deal.clientId,
        event,
        dedupKey,
        text: "",
        status: "PENDING",
        manual,
      },
      select: { id: true },
    });
  } catch {
    return { status: "SKIPPED", reason: "Уже отправляли по этому событию" };
  }

  const finish = async (
    status: "SENT" | "FAILED" | "SKIPPED" | "PENDING",
    fields: {
      text?: string;
      error?: string;
      channel?: string;
      target?: string;
    },
  ) => {
    await prisma.notifyLog.update({
      where: { id: logRow.id },
      data: {
        status,
        text: fields.text ?? "",
        error: fields.error ?? null,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        channel: (fields.channel as never) ?? null,
        target: fields.target ?? null,
        sentAt: status === "SENT" ? new Date() : null,
      },
    });
  };

  // ─── Текст ───
  const company = await readCompany();
  const amount = dealAmount(
    deal.items.map((i) => ({ lineTotal: Number(i.lineTotal) })),
    Number(deal.discount),
    Number(deal.amount),
  );
  const vars = notifyVars({
    clientName: deal.client.name,
    deal: {
      number: deal.number,
      amount,
      paid: paidTotal(deal.payments.map((p) => ({ amount: Number(p.amount) }))),
      itemName: deal.itemName,
      readyAt: deal.readyAt,
      publicToken: deal.publicToken,
    },
    company: {
      name: company.name,
      phone: company.phone,
      reviewLink: company.reviewLink,
      publicUrl: publicUrl(),
    },
  });

  // Ручная отправка обходит галочку события: менеджер решил написать сам
  const built = manual
    ? buildNotifyText(
        event,
        {
          ...settings,
          templates: {
            ...settings.templates,
            [event]: {
              enabled: true,
              text: settings.templates[event]?.text ?? "",
            },
          },
        },
        vars,
      )
    : buildNotifyText(event, settings, vars);

  if (!built.ok) {
    await finish("SKIPPED", { error: built.reason });
    return { status: "SKIPPED", reason: built.reason, logId: logRow.id };
  }

  // ─── Тихие часы ───
  // Сообщение не выбрасываем: оно остаётся PENDING, и утренний прогон его
  // дошлёт. Разбудить клиента в полночь хуже, чем написать на пару часов позже.
  if (!manual && !canSendNow(new Date(), settings)) {
    await finish("PENDING", { text: built.text, error: "Тихие часы" });
    return { status: "PENDING", logId: logRow.id, reason: "Тихие часы" };
  }

  // ─── Канал ───
  const target = pickChannel({
    conversations: deal.client.conversations,
    order: settings.channelOrder,
    phone: smsPhone(deal.client.phone) || null,
    smsEnabled: await isFeatureOn("sms"),
  });
  if (!target) {
    const reason = "Нет канала: клиент нигде не писал и телефон не подходит";
    await finish("SKIPPED", { text: built.text, error: reason });
    return { status: "SKIPPED", reason, logId: logRow.id };
  }

  // ─── Отправка ───
  try {
    if (target.sms) {
      await sendSms(target.target, built.text);
    } else {
      const connector = CONNECTORS[target.channel];
      if (!connector?.send)
        throw new Error(`Канал ${target.channel} не умеет отправлять`);
      await connector.send(target.target, built.text);
    }
    await finish("SENT", {
      text: built.text,
      channel: target.sms ? "OTHER" : target.channel,
      target: target.target,
    });
    log("info", {
      event: "notify.sent",
      dealId: deal.id,
      notifyEvent: event,
      channel: target.sms ? "SMS" : target.channel,
    });
    return { status: "SENT", logId: logRow.id };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await finish("FAILED", {
      text: built.text,
      error: reason,
      channel: target.sms ? "OTHER" : target.channel,
      target: target.target,
    });
    log("warn", {
      event: "notify.failed",
      dealId: deal.id,
      notifyEvent: event,
      err: reason,
    });
    return { status: "FAILED", logId: logRow.id, reason };
  }
}

/**
 * Событие смены этапа → уведомление, если этап помечен как «принят» или
 * «готов». Настройка может указывать этапы явно; пусто — определяем сами:
 * приёмка это этап начала выручки, выдача ищется по названию.
 */
export async function notifyStageChanged(
  dealId: string,
  stage: { id: string; name: string; revenueStart: boolean; kind: string },
): Promise<void> {
  if (!(await isFeatureOn("notify"))) return;
  const settings = await getNotifySettings();

  const isAccepted = settings.acceptedStageId
    ? stage.id === settings.acceptedStageId
    : stage.revenueStart;

  const isReady = settings.readyStageId
    ? stage.id === settings.readyStageId
    : /выдач/i.test(stage.name);

  const care = await readCareSettings();
  if (isAccepted && !care.enabled) {
    await notifyDeal({ dealId, event: "ORDER_ACCEPTED", dedupKey: stage.id });
  }
  if (isReady && stage.kind === "OPEN" && !care.enabled) {
    await notifyDeal({ dealId, event: "ORDER_READY", dedupKey: stage.id });
  }
}

/** Раз в сутки — этого хватает для сроков, которые считаются в днях. */
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * Досылка сообщений, отложенных тихими часами. Берём только PENDING и
 * повторяем их как ручные — событие уже разрешалось при постановке.
 */
export async function flushPendingNotifications(): Promise<number> {
  if (!(await isFeatureOn("notify"))) return 0;
  const settings = await getNotifySettings();
  if (!settings.enabled) return 0;
  if (!canSendNow(new Date(), settings)) return 0;

  const care = await readCareSettings();
  if (care.enabled)
    await prisma.notifyLog.updateMany({
      where: {
        status: "PENDING",
        event: {
          in: [
            "ORDER_ACCEPTED",
            "ORDER_READY",
            "PICKUP_REMINDER",
            "AFTER_ISSUE",
          ],
        },
      },
      data: { status: "SKIPPED", error: "Событие обслуживает система заботы" },
    });
  const pending = await prisma.notifyLog.findMany({
    where: {
      status: "PENDING",
      createdAt: { gte: new Date(Date.now() - 3 * DAY_MS) },
    },
    select: { id: true, dealId: true, event: true, dedupKey: true },
    take: 200,
  });

  let sent = 0;
  for (const row of pending) {
    if (!row.dealId) continue;
    // Старую запись убираем: повтор создаст свежую с тем же ключом
    await prisma.notifyLog
      .delete({ where: { id: row.id } })
      .catch(() => undefined);
    const res = await notifyDeal({
      dealId: row.dealId,
      event: row.event as NotifyEventCode,
      dedupKey: row.dedupKey,
    });
    if (res.status === "SENT") sent += 1;
  }
  return sent;
}

/**
 * Напоминание о невыкупленном заказе: готов, лежит дольше срока, ещё не выдан.
 * «Готов» определяем по дате готовности из карточки — она заполняется при
 * приёмке и не зависит от того, как переименуют этапы.
 */
export async function remindAboutPickup(): Promise<number> {
  if (!(await isFeatureOn("notify"))) return 0;
  const settings = await getNotifySettings();
  if (!settings.enabled) return 0;

  if ((await readCareSettings()).enabled) return 0;
  const edge = new Date(Date.now() - settings.pickupReminderDays * DAY_MS);
  const deals = await prisma.deal.findMany({
    where: {
      notifyLogs: {
        some: { event: "ORDER_READY", status: "SENT", sentAt: { lte: edge } },
      },
      closedAt: null, // ещё не выдан и не потерян
      stage: { kind: "OPEN" },
    },
    select: { id: true },
    take: 100,
  });

  let sent = 0;
  for (const d of deals) {
    const res = await notifyDeal({ dealId: d.id, event: "PICKUP_REMINDER" });
    if (res.status === "SENT") sent += 1;
  }
  return sent;
}

/** Спасибо и просьба об отзыве через сутки после выдачи. */
export async function askForReview(): Promise<number> {
  if (!(await isFeatureOn("notify"))) return 0;
  const settings = await getNotifySettings();
  if (!settings.enabled) return 0;

  if ((await readCareSettings()).enabled) return 0;
  const until = new Date(Date.now() - settings.afterIssueHours * HOUR_MS);
  const deals = await prisma.deal.findMany({
    where: {
      closedAt: {
        not: null,
        lte: until,
        gte: new Date(Date.now() - 14 * DAY_MS),
      },
      stage: { kind: "WON" },
      askReview: true,
    },
    select: { id: true },
    take: 100,
  });

  let sent = 0;
  for (const d of deals) {
    const res = await notifyDeal({ dealId: d.id, event: "AFTER_ISSUE" });
    if (res.status === "SENT") sent += 1;
  }
  return sent;
}

let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Фоновые прогоны автоуведомлений. Запускаются всегда, но каждый прогон
 * первым делом проверяет флаг модуля — при выключенном модуле это одно
 * дешёвое чтение настройки раз в полчаса.
 */
export function startNotifyJobs(): void {
  if (timer) return;
  const run = async () => {
    try {
      const flushed = await flushPendingNotifications();
      const reminders = await remindAboutPickup();
      const reviews = await askForReview();
      if (flushed + reminders + reviews > 0) {
        log("info", { event: "notify.jobs", flushed, reminders, reviews });
      }
    } catch (err) {
      log("error", { event: "notify.jobs.failed", err: String(err) });
    }
  };

  // Первый прогон — через минуту после старта, чтобы не мешать подъёму API
  setTimeout(run, 60_000);
  timer = setInterval(run, 30 * 60_000);
}
