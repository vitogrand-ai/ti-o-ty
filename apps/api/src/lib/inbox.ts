import { type InboxWebhookInput, normalizePhone } from "@crmbase/shared";
import { prisma } from "../db";
import { autoLeadFromConversation } from "./autoLead";

/**
 * Приём сообщения в инбокс «Диалоги».
 * Идемпотентен по externalMessageId: повторная доставка того же сообщения
 * канала (ретраи вебхука) не создаёт дублей.
 * Диалог ищется/создаётся по паре (channel, externalId); при создании
 * пытаемся автоматически привязать клиента по телефону.
 *
 * `clientId` задаётся, когда клиент известен точно и без телефона: вопрос с
 * публичной страницы заказа принадлежит клиенту ЭТОГО заказа, а не тому, чей
 * номер вписали в форму — иначе переписка уехала бы в чужую карточку.
 *
 * `direction: "OUT"` — для каналов, где менеджер отвечает и мимо CRM (опрос
 * Авито втягивает ответы из приложения): такое сообщение не увеличивает
 * «непрочитанные» и не переоткрывает диалог из архива.
 *
 * `tgBusinessConnId` — Telegram для бизнеса: по нему ответ из CRM уходит от
 * имени рабочего аккаунта. Обновляется с каждым сообщением: после
 * переподключения бота Telegram выдаёт новый id.
 */
export async function ingestIncoming(
  input: InboxWebhookInput & {
    clientId?: string | null;
    direction?: "IN" | "OUT";
    tgBusinessConnId?: string | null;
    edited?: boolean;
    sentAt?: Date;
  },
) {
  const direction = input.direction ?? "IN";
  const sentAt = input.sentAt ?? new Date();
  // Новый диалог заводит клиента и сделку — но только по первому входящему
  let isNew = false;
  let convo = await prisma.conversation.findUnique({
    where: {
      channel_externalId: {
        channel: input.channel,
        externalId: input.externalId,
      },
    },
  });

  if (!convo) {
    // Автопривязка клиента: явно указанный побеждает, иначе — если
    // идентификатор контакта похож на телефон, ищем клиента с тем же
    // каноническим номером.
    let clientId = input.clientId ?? null;
    if (!clientId) {
      const phoneNorm = normalizePhone(input.contactHandle ?? input.externalId);
      const found = phoneNorm
        ? await prisma.client.findFirst({
            where: {
              mergedIntoId: null,
              OR: [{ phoneNorm }, { phoneAliases: { has: phoneNorm } }],
            },
            select: { id: true },
          })
        : null;
      clientId = found?.id ?? null;
    }

    convo = await prisma.conversation.create({
      data: {
        channel: input.channel,
        externalId: input.externalId,
        contactName: input.contactName ?? null,
        contactHandle: input.contactHandle ?? null,
        clientId,
        lastMessageAt: sentAt,
        tgBusinessConnId: input.tgBusinessConnId ?? null,
      },
    });
    isNew = true;
  }

  // Дедупликация по id сообщения в канале (уникальный индекс на
  // (conversationId, externalId); NULL-ы не конфликтуют).
  if (input.externalMessageId) {
    const dup = await prisma.message.findUnique({
      where: {
        conversationId_externalId: {
          conversationId: convo.id,
          externalId: input.externalMessageId,
        },
      },
      select: { id: true },
    });
    if (dup) {
      if (input.edited)
        await prisma.message.update({
          where: { id: dup.id },
          data: {
            text: input.text,
            attachments: input.attachments?.length
              ? input.attachments
              : undefined,
          },
        });
      return { convo, message: null, duplicate: true as const };
    }
  }

  const message = await prisma.message
    .create({
      data: {
        conversationId: convo.id,
        direction,
        text: input.text,
        // Фото и файлы канала — иначе в CRM от сообщения остаётся «[вложение]»
        attachments: input.attachments?.length ? input.attachments : undefined,
        externalId: input.externalMessageId ?? null,
        createdAt: sentAt,
      },
    })
    .catch(async (error: unknown) => {
      // Вебхук может прийти одновременно с сохранением ответа из CRM.
      if (
        input.externalMessageId &&
        (error as { code?: string })?.code === "P2002"
      ) {
        const existing = await prisma.message.findUnique({
          where: {
            conversationId_externalId: {
              conversationId: convo.id,
              externalId: input.externalMessageId,
            },
          },
        });
        if (existing) return null;
      }
      throw error;
    });
  if (!message) return { convo, message: null, duplicate: true as const };

  await prisma.conversation.update({
    where: { id: convo.id },
    data: {
      // Исходящее из приложения канала не трогает счётчик и архив
      ...(direction === "IN"
        ? { unread: { increment: 1 }, closed: false }
        : {}),
      // Имя из канала берём только пока своего нет: ручное переименование
      // в CRM не должно затираться каждым новым входящим
      ...(input.contactName && !convo.contactName
        ? { contactName: input.contactName }
        : {}),
      ...(input.tgBusinessConnId &&
      input.tgBusinessConnId !== convo.tgBusinessConnId
        ? { tgBusinessConnId: input.tgBusinessConnId }
        : {}),
    },
  });
  // История канала сохраняет исходное время и не вытесняет новые сообщения.
  await prisma.conversation.updateMany({
    where: { id: convo.id, lastMessageAt: { lte: sentAt } },
    data: {
      lastMessageAt: sentAt,
      lastMessageText: input.text.slice(0, 500),
      lastDirection: direction,
    },
  });

  if (direction === "IN") {
    await prisma.task.updateMany({
      where: {
        conversationId: convo.id,
        careKey: `snooze:${convo.id}`,
        done: false,
      },
      data: { done: true },
    });
    await prisma.conversation.update({
      where: { id: convo.id },
      data: { snoozeUntil: null, snoozeNote: null },
    });
  }

  // Заявка из клиентского канала должна сразу попадать в воронку и в базу
  // клиентов, а не оставаться одной перепиской (доработка 6, п. 2).
  let dealId: string | null = null;
  if (isNew && direction === "IN") {
    dealId = await autoLeadFromConversation(convo, input.text);
  }

  return { convo, message, duplicate: false as const, dealId };
}

/**
 * Знаем ли уже сообщение канала с таким id (в любом диалоге).
 * Нужно опросу Авито: по списку чатов быстро отсечь те, где нового нет.
 */
export async function messageExistsByExternalId(
  externalId: string,
): Promise<boolean> {
  const hit = await prisma.message.findFirst({
    where: { externalId },
    select: { id: true },
  });
  return !!hit;
}
