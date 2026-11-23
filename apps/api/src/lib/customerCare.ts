import {
  CARE_DEFAULTS,
  careEventTitle,
  CARE_KEY,
  CARE_LEGACY_EVENTS,
  CARE_TEMPLATES,
  careSettings,
  careSurveySelected,
  hasCarePlaceholders,
  renderCareText,
} from "@crmbase/shared";
import type { Prisma } from "@prisma/client";
import { CONNECTORS } from "../connectors";
import { prisma } from "../db";
import { getLoyaltySettings } from "./loyalty";
import { log } from "./log";
import { newPortalToken } from "./portal";
import { canSendNow } from "./notifyRules";
import { getNotifySettings } from "./notify";
import { readCompany } from "./settings";

const DAY = 86_400_000;
export async function readCareSettings() {
  const row = await prisma.setting.findUnique({ where: { key: CARE_KEY } });
  const parsed = careSettings.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : CARE_DEFAULTS;
}
export async function careTemplates(vars: Record<string, string> = {}) {
  const cfg = await readCareSettings();
  return CARE_TEMPLATES.map((t) => ({
    code: t.code,
    title: t.title,
    text: renderCareText(cfg.templates[t.code] ?? t.text, {
      канал: cfg.telegramUrl,
      ...vars,
    }),
  }));
}
export async function ensureCareTask(
  tx: Prisma.TransactionClient,
  input: {
    key: string;
    title: string;
    dueAt: Date;
    clientId?: string | null;
    dealId?: string | null;
    conversationId?: string | null;
    assigneeId?: string | null;
  },
) {
  return tx.task.upsert({
    where: { careKey: input.key },
    create: {
      careKey: input.key,
      title: input.title,
      dueDate: input.dueAt,
      clientId: input.clientId,
      dealId: input.dealId,
      conversationId: input.conversationId,
      assigneeId: input.assigneeId,
    },
    update: {},
  });
}
type JobInput = {
  key: string;
  event: string;
  dueAt: Date;
  dealId?: string | null;
  clientId?: string | null;
  conversationId?: string | null;
  payload?: Prisma.InputJsonObject;
};
export async function queueCare(tx: Prisma.TransactionClient, input: JobInput) {
  return tx.careJob.upsert({
    where: { key: input.key },
    create: input,
    update: {},
  });
}

/** Событие сохраняется в той же транзакции, что этап. Перезапуск не теряет планирование. */
export async function recordCareStage(
  tx: Prisma.TransactionClient,
  dealId: string,
  stageId: string,
  enteredAt: Date,
) {
  const cfg = await readCareSettings();
  const stage = await tx.stage.findUnique({ where: { id: stageId } });
  const assessment = stage
    ? await tx.stage.findFirst({
        where: {
          pipelineId: stage.pipelineId,
          ...(cfg.assessmentStageId
            ? { id: cfg.assessmentStageId }
            : { name: { equals: "Оценка работ", mode: "insensitive" } }),
        },
        orderBy: { position: "asc" },
      })
    : null;
  if (
    stage &&
    assessment &&
    !stage.isJunk &&
    stage.kind !== "LOST" &&
    stage.position >= assessment.position
  ) {
    await tx.deal.updateMany({
      where: { id: dealId, assessmentAt: null },
      data: { assessmentAt: enteredAt },
    });
  }
  if (stage?.isWorkshop) {
    const { notifyStaff } = await import("./revision9");
    const order = await tx.deal.findUnique({
      where: { id: dealId },
      select: { number: true, title: true },
    });
    await notifyStaff(tx, {
      key: `arrival:${dealId}:${enteredAt.toISOString()}`,
      kind: "WORKSHOP_ARRIVAL",
      title: `Новый заказ в цехе${order ? ` №${order.number}` : ""}`,
      text: [stage.name, order?.title].filter(Boolean).join(" · "),
      dealId,
      roles: ["TECHNOLOGIST"],
    });
  }
  if (!cfg.enabled) return;
  await queueCare(tx, {
    key: `schedule:${dealId}:${enteredAt.toISOString()}`,
    event: "SCHEDULE_DEAL",
    dealId,
    dueAt: enteredAt,
    payload: { stageId, enteredAt: enteredAt.toISOString() },
  });
}

/** Создаётся только при новом переходе. Исторические заказы сами в рассылку не попадают. */
export async function scheduleCareDeal(dealId: string) {
  const cfg = await readCareSettings();
  if (!cfg.enabled) return;
  await prisma.$transaction(async (tx) => {
    const d = await tx.deal.findUnique({
      where: { id: dealId },
      include: { stage: true, client: true },
    });
    if (!d) return;
    const base = { dealId: d.id, clientId: d.clientId };
    const entered = d.stageEnteredAt;
    const episode = `${d.id}:${entered.toISOString()}`;
    const task = async (suffix: string, title: string, days: number) =>
      ensureCareTask(tx, {
        ...base,
        key: `${episode}:${suffix}`,
        title,
        dueAt: new Date(+entered + days * DAY),
        assigneeId: d.ownerId || cfg.administratorId || null,
      });
    // Завершённые задачи остаются в истории; неактуальные напоминания снимаются.
    await tx.task.updateMany({
      where: {
        dealId,
        done: false,
        careKey: { startsWith: `stage:${d.id}:` },
        NOT: { careKey: { startsWith: `stage:${episode}:` } },
      },
      data: { done: true },
    });
    if (
      d.stageId === cfg.acceptedStageId ||
      (!cfg.acceptedStageId && d.stage.revenueStart)
    ) {
      await tx.deal.updateMany({
        where: { id: d.id, careAcceptedAt: null },
        data: { careAcceptedAt: entered },
      });
      await queueCare(tx, {
        ...base,
        key: `${d.id}:ACCEPTED`,
        event: "ACCEPTED",
        dueAt: entered,
      });
    }
    if (cfg.readyStageId && d.stageId === cfg.readyStageId)
      await queueCare(tx, {
        ...base,
        key: `${d.id}:READY`,
        event: "READY",
        dueAt: entered,
      });
    if (d.stageId === cfg.assessmentStageId) {
      await ensureCareTask(tx, {
        ...base,
        key: `stage:${episode}:message`,
        title: `Оценка работ №${d.number}: написать клиенту (шаблон «Нет ответа на оценку»)`,
        dueAt: new Date(+entered + 3 * DAY),
        assigneeId: d.ownerId || cfg.administratorId || null,
      });
      await ensureCareTask(tx, {
        ...base,
        key: `stage:${episode}:call`,
        title: `Оценка работ №${d.number}: позвонить клиенту, записать результат`,
        dueAt: new Date(+entered + 6 * DAY),
        assigneeId: d.ownerId || cfg.administratorId || null,
      });
      await queueCare(tx, {
        ...base,
        key: `${episode}:ASSESSMENT_WAIT`,
        event: "ASSESSMENT_WAIT",
        dueAt: new Date(+entered + 10 * DAY),
        payload: { stageId: d.stageId, enteredAt: entered.toISOString() },
      });
    }
    if (d.stageId === cfg.waitingStageId) {
      await ensureCareTask(tx, {
        ...base,
        key: `stage:${episode}:wait-message`,
        title: `Ждун №${d.number}: написать клиенту (шаблон «Ждун»)`,
        dueAt: new Date(+entered + 10 * DAY),
        assigneeId: d.ownerId || cfg.administratorId || null,
      });
      await ensureCareTask(tx, {
        ...base,
        key: `stage:${episode}:wait-call`,
        title: `Ждун №${d.number}: позвонить; при отсутствии ответа и нового заказа оформить отказ с источником и причиной`,
        dueAt: new Date(+entered + 20 * DAY),
        assigneeId: d.ownerId || cfg.administratorId || null,
      });
    }
    if (d.stage.isJunk)
      await queueCare(tx, {
        ...base,
        key: `${d.clientId}:TELEGRAM`,
        event: "TELEGRAM",
        dueAt: entered,
      });
    if (d.stage.kind === "WON") {
      if (d.askReview)
        await queueCare(tx, {
          ...base,
          key: `${d.id}:REVIEW`,
          event: "REVIEW",
          dueAt: entered,
        });
      await queueCare(tx, {
        ...base,
        key: `${d.id}:LOYALTY`,
        event: "LOYALTY",
        dueAt: new Date(+entered + 10 * DAY),
      });
      const selection = await tx.careJob.upsert({
        where: { key: `${d.id}:NPS_SELECTION` },
        create: {
          ...base,
          key: `${d.id}:NPS_SELECTION`,
          event: "NPS_SELECTION",
          dueAt: entered,
          status: "DONE",
          payload: {
            selected: careSurveySelected(
              d.number,
              cfg.npsMode,
              cfg.npsEvery,
              Math.random(),
            ),
            days: cfg.npsDays,
          },
        },
        update: {},
      });
      const selected = selection.payload as { selected: boolean; days: number };
      if (selected.selected) {
        await tx.careSurvey.upsert({
          where: { dealId },
          create: {
            dealId,
            token: newPortalToken(),
            expiresAt: new Date(+entered + (cfg.npsDays + 30) * DAY),
          },
          update: {},
        });
        await queueCare(tx, {
          ...base,
          key: `${d.id}:NPS`,
          event: "NPS",
          dueAt: new Date(+entered + selected.days * DAY),
        });
      }
      // Это задача человеку, не автоматическая рекламная рассылка.
      await task(
        "repeat",
        `Повторный контакт №${d.number}: проверить согласие и актуальность; шаблон «Повторный контакт»`,
        cfg.repeatBuyerDays,
      );
    }
    if (d.stage.kind === "LOST" && !d.stage.isJunk) {
      const competitor = /конкурент|другого/i.test(d.lostReason ?? "");
      await task(
        "lost",
        competitor
          ? `Уточнить результат у другого: №${d.number}; писать только по договорённости`
          : `Отказ №${d.number}: проверить разрешение и согласовать дату повторного контакта`,
        competitor ? cfg.competitorDays : cfg.repeatLeadDays,
      );
    }
  });
}

export async function scheduleCareConversation(id: string) {
  const cfg = await readCareSettings();
  if (!cfg.enabled) return;
  const c = await prisma.conversation.findUnique({ where: { id } });
  if (!c) return;
  const taskKey = `conversation:${id}:${c.updatedAt.toISOString()}:lost`;
  await prisma.$transaction(async (tx) => {
    const needsTask =
      ["LEAD", "CLIENT"].includes(c.kind) &&
      c.leadStatus === "LOST" &&
      !/неквал/i.test(c.lostReason ?? "");
    await tx.task.updateMany({
      where: {
        conversationId: id,
        done: false,
        careKey: { startsWith: `conversation:${id}:` },
        ...(needsTask ? { NOT: { careKey: taskKey } } : {}),
      },
      data: { done: true },
    });
    if (!["LEAD", "CLIENT"].includes(c.kind)) return;
    if (c.leadStatus === "LOST" && /неквал/i.test(c.lostReason ?? "")) {
      await queueCare(tx, {
        key: `${c.clientId || c.id}:TELEGRAM`,
        event: "TELEGRAM",
        dueAt: new Date(),
        clientId: c.clientId,
        conversationId: id,
      });
    } else if (c.leadStatus === "LOST") {
      const competitor = /конкурент|другого/i.test(c.lostReason ?? "");
      await ensureCareTask(tx, {
        key: taskKey,
        title: competitor
          ? "Уточнить, устроила ли работа у другого; писать только по договорённости"
          : "Отказ: проверить разрешение и согласовать повторный контакт",
        clientId: c.clientId,
        conversationId: id,
        assigneeId: cfg.administratorId || null,
        dueAt: new Date(
          Date.now() +
            (competitor ? cfg.competitorDays : cfg.repeatLeadDays) * DAY,
        ),
      });
    }
  });
}

export async function careVars(
  input: {
    dealId?: string | null;
    clientId?: string | null;
    conversationId?: string | null;
  },
  createLink = false,
): Promise<Record<string, string>> {
  const [company, loyalty, cfg] = await Promise.all([
    readCompany(),
    getLoyaltySettings(),
    readCareSettings(),
  ]);
  const deal = input.dealId
    ? await prisma.deal.findUnique({ where: { id: input.dealId } })
    : null;
  const clientId = deal?.clientId || input.clientId;
  const client = clientId
    ? await prisma.client.findUnique({
        where: { id: clientId },
        include: { loyalty: true },
      })
    : null;
  const baseUrl = (
    process.env.PUBLIC_CRM_URL ??
    process.env.PUBLIC_API_URL ??
    ""
  )
    .trim()
    .replace(/\/$/, "");
  let token = deal?.publicToken;
  if (deal && !token && createLink && /^https?:\/\//.test(baseUrl)) {
    // Условная запись не перетирает ссылку, созданную другим запросом.
    await prisma.deal.updateMany({
      where: { id: deal.id, publicToken: null },
      data: { publicToken: newPortalToken() },
    });
    token = (
      await prisma.deal.findUnique({
        where: { id: deal.id },
        select: { publicToken: true },
      })
    )?.publicToken;
  }
  const vars: Record<string, string> = {
    имя: client?.name || "Здравствуйте",
    канал: cfg.telegramUrl,
    процент: String(Math.min(50, loyalty.redeemCapPct)),
    скидкаДруга: String(loyalty.referralInviteeDiscountPct),
    бонусДруга: String(loyalty.referralInviter),
  };
  if (company.reviewLink) vars.отзыв = company.reviewLink;
  if (deal) vars.номер = String(deal.number);
  if (client && loyalty.enabled)
    vars.бонусы = String(client.loyalty?.balance ?? 0);
  if (token && /^https?:\/\//.test(baseUrl))
    vars.ссылка = `${baseUrl}/o/${token}`;
  if (deal) {
    const survey = await prisma.careSurvey.findUnique({
      where: { dealId: deal.id },
    });
    if (survey && /^https?:\/\//.test(baseUrl))
      vars.анкета = `${baseUrl}/api/care-survey/${survey.token}`;
  }
  return vars;
}

/** Одно предупреждение за 30 дней на клиента и дату сгорания. Баланс проверяем перед отправкой. */
async function queueExpiryWarnings(now: Date) {
  const loyalty = await getLoyaltySettings();
  if (!loyalty.enabled) return;
  const batches = await prisma.loyaltyTxn.findMany({
    where: {
      remaining: { gt: 0 },
      expiresAt: { gt: now, lte: new Date(+now + 30 * DAY) },
    },
    select: { expiresAt: true, account: { select: { clientId: true } } },
  });
  const groups = new Map(
    batches.map((b) => [
      `${b.account.clientId}:${b.expiresAt!.toISOString().slice(0, 10)}`,
      b,
    ]),
  );
  for (const [key, b] of groups) {
    const deal = await prisma.deal.findFirst({
      where: {
        clientId: b.account.clientId,
        OR: [
          { acceptedAt: { not: null } },
          { careAcceptedAt: { not: null } },
          { stage: { kind: "WON" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    await queueCare(prisma, {
      key: `${key}:EXPIRY`,
      event: "EXPIRY",
      clientId: b.account.clientId,
      dealId: deal?.id,
      dueAt: now,
      payload: { expiryDay: b.expiresAt!.toISOString().slice(0, 10) },
    });
  }
}

/** Один обработчик очереди. PROCESSING после сбоя не повторяем автоматически: доставка могла состояться. */
export async function runCareJobs(now = new Date()) {
  const cfg = await readCareSettings();
  if (!cfg.enabled) return 0;
  await queueExpiryWarnings(now);
  const quiet = await getNotifySettings();
  const maySend =
    cfg.sendEnabled && canSendNow(now, { ...quiet, enabled: true });
  const jobs = await prisma.careJob.findMany({
    where: {
      status: "PENDING",
      dueAt: { lte: now },
      ...(!maySend
        ? { event: { in: ["ASSESSMENT_WAIT", "SCHEDULE_DEAL"] } }
        : {}),
    },
    orderBy: { dueAt: "asc" },
    take: 200,
  });
  let sent = 0;
  for (const job of jobs) {
    const internal = ["ASSESSMENT_WAIT", "SCHEDULE_DEAL"].includes(job.event);
    if (!internal && !maySend) continue;
    const claimed = await prisma.careJob.updateMany({
      where: { id: job.id, status: "PENDING" },
      data: { status: "PROCESSING", startedAt: now },
    });
    if (!claimed.count) continue;
    try {
      const deal = job.dealId
        ? await prisma.deal.findUnique({
            where: { id: job.dealId },
            include: { stage: true },
          })
        : null;
      if (job.dealId && !deal) {
        await prisma.careJob.update({
          where: { id: job.id },
          data: { status: "CANCELLED", error: "Заказ удалён" },
        });
        continue;
      }
      if (
        (job.clientId &&
          !(await prisma.client.findUnique({
            where: { id: job.clientId },
            select: { id: true },
          }))) ||
        (job.conversationId &&
          !(await prisma.conversation.findUnique({
            where: { id: job.conversationId },
            select: { id: true },
          })))
      ) {
        await prisma.careJob.update({
          where: { id: job.id },
          data: { status: "CANCELLED", error: "Клиент или диалог удалён" },
        });
        continue;
      }
      if (job.event === "SCHEDULE_DEAL") {
        const payload = job.payload as { stageId: string; enteredAt: string };
        if (
          deal?.stageId === payload.stageId &&
          deal.stageEnteredAt.toISOString() === payload.enteredAt
        )
          await scheduleCareDeal(deal.id);
      } else if (job.event === "ASSESSMENT_WAIT") {
        const payload = job.payload as { stageId: string; enteredAt: string };
        const hasPlan = await prisma.task.count({
          where: { dealId: job.dealId, done: false, dueDate: { gt: now } },
        });
        const hasReply = deal
          ? await prisma.message.count({
              where: {
                conversation: { clientId: deal.clientId },
                direction: "IN",
                createdAt: { gt: new Date(payload.enteredAt) },
              },
            })
          : 0;
        if (
          deal &&
          deal.stageId === payload.stageId &&
          deal.stageEnteredAt.toISOString() === payload.enteredAt &&
          !deal.acceptedAt &&
          !deal.careAcceptedAt &&
          !hasPlan &&
          !hasReply &&
          cfg.waitingStageId
        ) {
          const waiting = await prisma.stage.findUnique({
            where: { id: cfg.waitingStageId },
          });
          if (
            waiting?.kind !== "OPEN" ||
            waiting.pipelineId !== deal.pipelineId
          )
            throw new Error(
              "Этап ожидания должен быть открытым и находиться в той же воронке",
            );
          const moved = await prisma.deal.updateMany({
            where: {
              id: deal.id,
              stageId: payload.stageId,
              stageEnteredAt: deal.stageEnteredAt,
            },
            data: { stageId: waiting.id, stageEnteredAt: now },
          });
          if (moved.count) await scheduleCareDeal(deal.id);
        }
      } else {
        const legacyEvent = CARE_LEGACY_EVENTS[job.event];
        if (legacyEvent && job.dealId) {
          const legacy = await prisma.notifyLog.findFirst({
            where: {
              dealId: job.dealId,
              event: legacyEvent,
              status: { in: ["SENT", "FAILED"] },
            },
            orderBy: { createdAt: "desc" },
          });
          if (legacy?.status === "SENT") {
            await prisma.careJob.update({
              where: { id: job.id },
              data: {
                status: "CANCELLED",
                error: "Это сообщение уже отправлено прежней автоматизацией",
              },
            });
            continue;
          }
          if (legacy?.status === "FAILED")
            throw new Error(
              "Проверьте результат прежней отправки в канале перед повтором",
            );
        }
        if (
          job.event === "ACCEPTED" &&
          (!deal?.careAcceptedAt || deal.stage.kind !== "OPEN")
        ) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: {
              status: "CANCELLED",
              error: "Сообщение о приёмке уже неактуально",
            },
          });
          continue;
        }
        if (job.event === "NPS") {
          const survey = await prisma.careSurvey.findUnique({
            where: { dealId: job.dealId! },
          });
          if (!survey || survey.answeredAt || survey.expiresAt <= now) {
            await prisma.careJob.update({
              where: { id: job.id },
              data: {
                status: "CANCELLED",
                error: "Анкета уже заполнена или срок ссылки истёк",
              },
            });
            continue;
          }
        }
        if (
          ["REVIEW", "LOYALTY", "NPS"].includes(job.event) &&
          (deal?.stage.kind !== "WON" ||
            (job.event === "REVIEW" && !deal.askReview))
        ) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: {
              status: "CANCELLED",
              error: "Заказ не выдан или запрос отзыва снят",
            },
          });
          continue;
        }
        if (
          ["READY", "PICKUP"].includes(job.event) &&
          (deal?.stage.kind !== "OPEN" || deal.stageId !== cfg.readyStageId)
        ) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: {
              status: "CANCELLED",
              error: "Заказ уже не находится на выдаче",
            },
          });
          continue;
        }
        if (
          job.event === "PICKUP" &&
          deal?.deliveryAt &&
          +deal.deliveryAt + DAY > +now
        ) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: {
              status: "PENDING",
              dueAt: new Date(+deal.deliveryAt + DAY),
            },
          });
          continue;
        }
        if (job.event === "REVIEW") {
          if ((await getLoyaltySettings()).reviewBonus !== 300)
            throw new Error(
              "Проверьте награду за отзыв в настройках: согласованы 300 бонусов",
            );
          const complaint = await prisma.complaint.count({
            where: {
              dealId: job.dealId,
              status: { notIn: ["RESOLVED", "REJECTED"] },
            },
          });
          if (complaint) {
            await prisma.careJob.update({
              where: { id: job.id },
              data: {
                status: "PENDING",
                dueAt: new Date(+now + DAY),
                error: "Сначала решить открытую жалобу",
              },
            });
            continue;
          }
        }
        if (
          job.event === "TELEGRAM" &&
          !job.conversationId &&
          !deal?.stage.isJunk
        ) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: { status: "CANCELLED" },
          });
          continue;
        }
        if (job.event === "TELEGRAM" && job.conversationId) {
          const c = await prisma.conversation.findUnique({
            where: { id: job.conversationId },
          });
          if (
            !c ||
            !["LEAD", "CLIENT"].includes(c.kind) ||
            c.leadStatus !== "LOST" ||
            !/неквал/i.test(c.lostReason ?? "")
          ) {
            await prisma.careJob.update({
              where: { id: job.id },
              data: { status: "CANCELLED" },
            });
            continue;
          }
        }
        if (job.event === "LOYALTY" && !(await getLoyaltySettings()).enabled) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: {
              status: "CANCELLED",
              error: "Программа лояльности выключена",
            },
          });
          continue;
        }
        const vars = await careVars(job, true);
        const extra = (job.payload ?? {}) as Record<string, string>;
        if (job.event === "EXPIRY") {
          const from = new Date(`${extra.expiryDay}T00:00:00Z`);
          const balance = await prisma.loyaltyTxn.aggregate({
            where: {
              account: { clientId: job.clientId! },
              remaining: { gt: 0 },
              expiresAt: { gte: from, lt: new Date(+from + DAY), gt: now },
            },
            _sum: { remaining: true },
          });
          if (
            !balance._sum.remaining ||
            !(await getLoyaltySettings()).enabled
          ) {
            await prisma.careJob.update({
              where: { id: job.id },
              data: {
                status: "CANCELLED",
                error: "Бонусы уже использованы или программа выключена",
              },
            });
            continue;
          }
          vars.сгорает = String(balance._sum.remaining);
          vars.дата = from.toLocaleDateString("ru-RU", {
            timeZone: "Europe/Moscow",
          });
        }
        const tpl = (await careTemplates({ ...vars, ...extra })).find(
          (t) => t.code === job.event,
        );
        if (!tpl || hasCarePlaceholders(tpl.text))
          throw new Error(
            "Не заполнены данные шаблона: ссылка, бонусы или реквизиты",
          );
        const convo = job.conversationId
          ? await prisma.conversation.findUnique({
              where: { id: job.conversationId },
            })
          : await prisma.conversation.findFirst({
              where: {
                clientId: job.clientId,
                kind: { in: ["LEAD", "CLIENT"] },
                channel: {
                  in: ["TELEGRAM", "WHATSAPP", "VK", "MAX", "AVITO", "EMAIL"],
                },
              },
              orderBy: { lastMessageAt: "desc" },
            });
        if (!convo)
          throw new Error(
            "Нет доступного диалога: свяжитесь с клиентом вручную",
          );
        const client = convo.clientId
          ? await prisma.client.findUnique({
              where: { id: convo.clientId },
              select: { careOptOut: true },
            })
          : null;
        if (convo.careOptOut || client?.careOptOut) {
          await prisma.careJob.update({
            where: { id: job.id },
            data: {
              status: "CANCELLED",
              error: "Клиент отказался от автоматических сообщений",
            },
          });
          continue;
        }
        const connector = CONNECTORS[convo.channel];
        if (!connector?.send || !connector.isConfigured())
          throw new Error("Канал не подключён или не поддерживает отправку");
        const receipt = await connector.send(convo.externalId, tpl.text);
        await prisma.$transaction(async (tx) => {
          const messageData = {
            conversationId: convo.id,
            direction: "OUT" as const,
            author: "Автоматизация заботы",
            text: tpl.text,
            deliveryState: "SENT",
            externalId: receipt?.externalId,
          };
          if (receipt?.externalId)
            await tx.message.upsert({
              where: {
                conversationId_externalId: {
                  conversationId: convo.id,
                  externalId: receipt.externalId,
                },
              },
              create: messageData,
              update: { author: messageData.author, deliveryState: "SENT" },
            });
          else await tx.message.create({ data: messageData });
          await tx.conversation.update({
            where: { id: convo.id },
            data: {
              lastMessageAt: now,
              lastMessageText: tpl.text.slice(0, 500),
              lastDirection: "OUT",
            },
          });
          await tx.careJob.update({
            where: { id: job.id },
            data: {
              text: tpl.text,
              status: "SENT",
              sentAt: now,
              conversationId: convo.id,
            },
          });
        });
        await prisma.task.updateMany({
          where: { careKey: `error:${job.id}`, done: false },
          data: { done: true },
        });
        if (job.event === "READY" && deal) {
          const agreed = deal.deliveryAt ? +deal.deliveryAt + DAY : 0;
          await queueCare(prisma, {
            key: `${deal.id}:PICKUP`,
            event: "PICKUP",
            dealId: deal.id,
            clientId: deal.clientId,
            dueAt: new Date(Math.max(+now + 3 * DAY, agreed)),
          });
        }
        sent++;
        continue;
      }
      await prisma.careJob.update({
        where: { id: job.id },
        data: { status: "DONE" },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await prisma.$transaction(async (tx) => {
        await tx.careJob.update({
          where: { id: job.id },
          data: { status: "FAILED", error: reason },
        });
        await ensureCareTask(tx, {
          key: `error:${job.id}`,
          title: `Проверить автоматизацию «${careEventTitle(job.event)}»: ${reason}. Перед повтором проверить доставку в канале.`,
          dueAt: now,
          dealId: job.dealId,
          clientId: job.clientId,
          conversationId: job.conversationId,
          assigneeId: cfg.administratorId || null,
        });
      });
      log("warn", { event: "careJobFailed", jobId: job.id, reason });
    }
  }
  return sent;
}

let running = false;
export function startCareJobs() {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runCareJobs();
    } catch (err) {
      log("error", { event: "careJobsFailed", err: String(err) });
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 60_000).unref();
  setInterval(() => void tick(), 60_000).unref();
}
