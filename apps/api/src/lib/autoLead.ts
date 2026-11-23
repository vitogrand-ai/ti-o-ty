/**
 * Автозаведение клиента и сделки по новому диалогу (доработка 6, п. 2).
 *
 * Было: заявка из ВКонтакте создавала только переписку в «Диалогах» —
 * ни карточки клиента, ни сделки в воронке. Менеджер видел сообщение, но
 * заявка не попадала в канбан и терялась.
 *
 * Стало: первое входящее из клиентского канала заводит карточку клиента
 * (или находит существующую по телефону) и сделку на первом этапе воронки
 * по умолчанию, а диалог привязывается к этой карточке.
 *
 * Осторожность здесь важнее полноты:
 *  - почта и звонки исключены — по почте приходят уведомления банков и
 *    сервисов, из них сделку заводить нельзя;
 *  - источник сделки берём по каналу — если такой уже заведён в справочнике;
 *  - любая ошибка гасится: сообщение клиента должно сохраниться в любом
 *    случае, даже если завести сделку не вышло.
 */
import { CHANNEL_LABELS, normalizePhone } from "@crmbase/shared";
import type { Conversation } from "@prisma/client";
import { prisma } from "../db";
import { log } from "./log";
import {
  acquisitionSource,
  samePartnerContact,
  isPartnerBusinessName,
} from "./revision8";

/** Каналы, из которых приходит именно заявка клиента. */
const LEAD_CHANNELS = new Set([
  "TELEGRAM",
  "WHATSAPP",
  "INSTAGRAM",
  "AVITO",
  "VK",
  "MAX",
  "WEB",
]);

/** Источник по каналу: находим в справочнике, при отсутствии — заводим. */
async function sourceIdFor(channel: string): Promise<string | null> {
  const name = acquisitionSource(channel);
  if (!name) return null;
  const found = await prisma.leadSource.findFirst({
    where: { name },
    select: { id: true },
  });
  if (found) return found.id;
  const created = await prisma.leadSource
    .create({ data: { name } })
    .catch(() => null);
  return created?.id ?? null;
}

/** Первый рабочий этап воронки по умолчанию. */
async function firstStage() {
  const pipeline =
    (await prisma.pipeline.findFirst({ where: { isDefault: true } })) ??
    (await prisma.pipeline.findFirst({
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    }));
  if (!pipeline) return null;
  return prisma.stage.findFirst({
    where: { pipelineId: pipeline.id, kind: "OPEN" },
    orderBy: { position: "asc" },
  });
}

/**
 * Завести клиента и сделку по свежему диалогу.
 * Возвращает id созданной сделки или null, если заводить нечего.
 */
export async function autoLeadFromConversation(
  convo: Conversation,
  firstText: string,
): Promise<string | null> {
  if (!LEAD_CHANNELS.has(convo.channel)) return null;
  if (convo.kind !== "LEAD") return null;

  try {
    const partners = await prisma.partner.findMany({
      select: { name: true, contact: true, phoneNorm: true },
    });
    if (
      isPartnerBusinessName(convo.contactName) ||
      partners.some((p) =>
        samePartnerContact(
          { name: convo.contactName, phone: convo.contactHandle },
          p,
        ),
      )
    ) {
      await prisma.conversation.update({
        where: { id: convo.id },
        data: { kind: "PARTNER" },
      });
      return null;
    }
    const handle = convo.contactHandle ?? "";
    const phoneNorm = normalizePhone(handle);
    const isEmail = handle.includes("@") && handle.includes(".");

    // Клиент: уже привязан к диалогу, найден по телефону или заводим нового
    let clientId = convo.clientId;
    if (!clientId && phoneNorm) {
      const found = await prisma.client.findFirst({
        where: {
          mergedIntoId: null,
          OR: [{ phoneNorm }, { phoneAliases: { has: phoneNorm } }],
        },
        select: { id: true },
      });
      clientId = found?.id ?? null;
    }
    if (
      clientId &&
      (await prisma.conversation.findFirst({
        where: { clientId, kind: "PARTNER" },
        select: { id: true },
      }))
    ) {
      await prisma.conversation.update({
        where: { id: convo.id },
        data: { kind: "PARTNER", clientId },
      });
      return null;
    }
    if (!clientId) {
      const client = await prisma.client.create({
        data: {
          name: convo.contactName || handle || "Новый контакт",
          phone: phoneNorm ? handle : null,
          phoneNorm,
          email: isEmail ? handle : null,
          notes: [
            `Заявка из «${CHANNEL_LABELS[convo.channel] ?? convo.channel}»`,
            !phoneNorm && !isEmail && handle
              ? `Контакт в канале: ${handle}`
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      });
      clientId = client.id;
    }

    // Диалог всегда должен указывать на карточку — иначе переписка «висит»
    if (convo.clientId !== clientId) {
      await prisma.conversation.update({
        where: { id: convo.id },
        data: { clientId },
      });
    }

    const stage = await firstStage();
    if (!stage) return null;

    // Открытая сделка у клиента уже есть — второй заявкой её не задваиваем
    const openDeal = await prisma.deal.findFirst({
      where: { clientId, stage: { kind: "OPEN" } },
      select: { id: true },
    });
    if (openDeal) return null;

    const sourceId = await sourceIdFor(convo.channel);
    const title =
      convo.contactName?.trim() ||
      firstText.trim().slice(0, 60) ||
      `Заявка из «${CHANNEL_LABELS[convo.channel] ?? convo.channel}»`;

    const { recordCareStage } = await import("./customerCare");
    const targetClientId = clientId;
    const deal = await prisma.$transaction(async (tx) => {
      const created = await tx.deal.create({
        data: {
          title,
          clientId: targetClientId,
          pipelineId: stage.pipelineId,
          stageId: stage.id,
          sourceId,
          amount: 0,
          notes: null, // Первое сообщение хранится в диалоге, а не в заметке заказа.
        },
        select: { id: true, stageEnteredAt: true },
      });
      await recordCareStage(tx, created.id, stage.id, created.stageEnteredAt);
      return created;
    });

    log("info", {
      event: "autoLeadCreated",
      channel: convo.channel,
      conversationId: convo.id,
      dealId: deal.id,
    });
    return deal.id;
  } catch (err) {
    // Сообщение клиента уже сохранено — падать из-за автоматики нельзя
    log("error", {
      event: "autoLeadFailed",
      conversationId: convo.id,
      err: String(err),
    });
    return null;
  }
}
