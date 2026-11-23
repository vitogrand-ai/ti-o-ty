import { levelFor } from "@crmbase/shared";
import { getLoyaltySettings } from "./loyalty";
import { prisma } from "../db";
import { HTTPException } from "hono/http-exception";

/** Архивируем дубль. Деньги, согласия и история остаются у основной карточки. */
export async function mergeClients(id: string, duplicateId: string) {
  const cfg = await getLoyaltySettings();
  return prisma.$transaction(
    async (tx) => {
      for (const key of [id, duplicateId].sort())
        await tx.$queryRaw`SELECT "id" FROM "Client" WHERE "id" = ${key} FOR UPDATE`;
      const main = await tx.client.findUnique({ where: { id } });
      const dup = await tx.client.findUnique({ where: { id: duplicateId } });
      if (!main || !dup)
        throw new HTTPException(404, { message: "Клиент не найден" });
      if (main.mergedIntoId || dup.mergedIntoId)
        throw new HTTPException(409, {
          message: "Карточка уже объединена. Обновите список клиентов",
        });
      if (
        main.referrerId &&
        dup.referrerId &&
        main.referrerId !== dup.referrerId
      )
        throw new HTTPException(409, {
          message:
            "У карточек разные партнёры-источники. Согласуйте основной источник перед объединением",
        });
      const accounts = await tx.loyaltyAccount.findMany({
        where: { clientId: { in: [id, duplicateId] } },
        orderBy: { id: "asc" },
      });
      for (const account of accounts)
        await tx.$queryRaw`SELECT "id" FROM "LoyaltyAccount" WHERE "id" = ${account.id} FOR UPDATE`;
      const a = await tx.loyaltyAccount.findUnique({ where: { clientId: id } });
      const b = await tx.loyaltyAccount.findUnique({
        where: { clientId: duplicateId },
      });
      if (a && b) {
        if (
          a.referredById &&
          b.referredById &&
          a.referredById !== b.referredById
        )
          throw new HTTPException(409, {
            message:
              "У карточек разные пригласившие клиенты. Согласуйте реферальную связь перед объединением",
          });
        // Цепочку приглашений нельзя замкнуть после объединения.
        const seen = new Set([a.id, b.id]);
        let parent = a.referredById || b.referredById;
        const chosenParent = parent;
        while (parent) {
          if (seen.has(parent))
            throw new HTTPException(409, {
              message:
                "Объединение создаёт цикл приглашений. Сначала согласуйте исправление реферальной связи",
            });
          seen.add(parent);
          parent =
            (
              await tx.loyaltyAccount.findUnique({
                where: { id: parent },
                select: { referredById: true },
              })
            )?.referredById ?? null;
        }
        await tx.loyaltyTxn.updateMany({
          where: { accountId: b.id },
          data: { accountId: a.id },
        });
        await tx.loyaltyAccount.updateMany({
          where: { referredById: b.id },
          data: { referredById: a.id },
        });
        await tx.loyaltyAccount.update({
          where: { id: a.id },
          data: {
            balance: a.balance + b.balance,
            lifetimeSpend: a.lifetimeSpend.add(b.lifetimeSpend),
            level: levelFor(Number(a.lifetimeSpend.add(b.lifetimeSpend)), cfg),
            referralAliases: [
              ...new Set([
                ...a.referralAliases,
                ...b.referralAliases,
                b.referralCode,
              ]),
            ],
            referredById: chosenParent,
            referralRewardedAt: a.referralRewardedAt || b.referralRewardedAt,
            inviteDiscountUsedAt:
              a.inviteDiscountUsedAt || b.inviteDiscountUsedAt,
            inviteDiscountDealId:
              a.inviteDiscountDealId || b.inviteDiscountDealId,
            inviteDiscountPct: Math.max(
              a.inviteDiscountPct,
              b.inviteDiscountPct,
            ),
          },
        });
        await tx.loyaltyAccount.delete({ where: { id: b.id } });
      } else if (b)
        await tx.loyaltyAccount.update({
          where: { id: b.id },
          data: { clientId: id },
        });
      await tx.deal.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.task.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.interaction.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.conversation.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.clientAttachment.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.complaint.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.notifyLog.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      // Старый счёт удалён. Его уведомление о сгорании заменяет расчёт по объединённому счёту.
      await tx.careJob.updateMany({
        where: { clientId: duplicateId, status: "PENDING", event: "EXPIRY" },
        data: { status: "CANCELLED" },
      });
      await tx.careJob.updateMany({
        where: { clientId: duplicateId },
        data: { clientId: id },
      });
      await tx.client.update({
        where: { id: duplicateId },
        data: { mergedIntoId: id, phoneNorm: null },
      });
      return tx.client.update({
        where: { id },
        data: {
          phone: main.phone || dup.phone,
          phoneNorm: main.phoneNorm || dup.phoneNorm,
          phoneAliases: [
            ...new Set([
              ...main.phoneAliases,
              ...dup.phoneAliases,
              ...(dup.phoneNorm ? [dup.phoneNorm] : []),
            ]),
          ],
          email: main.email || dup.email,
          company: main.company || dup.company,
          inn: main.inn || dup.inn,
          npsScore:
            dup.npsAt && (!main.npsAt || dup.npsAt > main.npsAt)
              ? dup.npsScore
              : main.npsScore,
          npsAt:
            dup.npsAt && (!main.npsAt || dup.npsAt > main.npsAt)
              ? dup.npsAt
              : main.npsAt,
          birthDate: main.birthDate || dup.birthDate,
          sourceId: main.sourceId || dup.sourceId,
          referrerId: main.referrerId || dup.referrerId,
          careOptOut: main.careOptOut || dup.careOptOut,
          vipOverride: main.vipOverride ?? dup.vipOverride,
          notes: [
            main.notes,
            dup.notes,
            `Объединена карточка «${dup.name}» (${duplicateId}), телефон: ${dup.phone || "не указан"}`,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      });
    },
    { timeout: 20000 },
  );
}
