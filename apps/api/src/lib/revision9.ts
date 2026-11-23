import { Prisma } from "@prisma/client";
import { prisma } from "../db";

/** Уведомления принадлежат сотруднику; клиентские данные не отправляются наружу. */
export async function notifyStaff(
  tx: Prisma.TransactionClient,
  input: {
    key: string;
    kind: string;
    title: string;
    text: string;
    dealId: string;
    roles: ("ADMIN" | "DIRECTOR" | "MANAGER" | "TECHNOLOGIST")[];
  },
) {
  const users = await tx.user.findMany({
    where: { active: true, role: { in: input.roles } },
    select: { id: true },
  });
  await tx.staffNotification.createMany({
    data: users.map((u) => ({
      userId: u.id,
      key: `${input.key}:${u.id}`,
      kind: input.kind,
      title: input.title,
      text: input.text,
      dealId: input.dealId,
    })),
    skipDuplicates: true,
  });
}

/** Общая блокировка заказа сериализует передачу, редактирование затрат и доставку. */
export async function lockDeal(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Deal" WHERE "id" = ${id} FOR UPDATE`;
}

export async function syncDeliveryQueue(dealId?: string) {
  const rows = await prisma.deal.findMany({
    where: {
      ...(dealId ? { id: dealId } : {}),
      stage: { kind: "OPEN" },
      deliveryAddress: { not: null },
    },
    select: {
      id: true,
      deliveryAddress: true,
      pickupAt: true,
      deliveryAt: true,
      client: { select: { name: true, phone: true } },
      deliveries: {
        select: {
          kind: true,
          status: true,
          autoKey: true,
          address: true,
          contact: true,
          plannedAt: true,
        },
      },
    },
  });
  const ids = rows.filter((d) => {
    if (!d.deliveryAddress?.trim()) return false;
    const kinds = [
      ...(d.pickupAt ? ["PICKUP" as const] : []),
      ...(d.deliveryAt || !d.pickupAt ? ["DELIVERY" as const] : []),
    ];
    const contact = [d.client.name, d.client.phone].filter(Boolean).join(" · ");
    return kinds.some((kind) => {
      const x = d.deliveries.find((t) => t.kind === kind);
      const planned = kind === "PICKUP" ? d.pickupAt : d.deliveryAt;
      return (
        !x ||
        (x.autoKey &&
          (x.status === "NEW" || x.status === "ASSIGNED") &&
          (x.address !== d.deliveryAddress ||
            x.contact !== contact ||
            x.plannedAt?.getTime() !== planned?.getTime()))
      );
    });
  });
  for (const { id } of ids)
    await prisma.$transaction(async (tx) => {
      await lockDeal(tx, id);
      const d = await tx.deal.findUnique({
        where: { id },
        include: { client: true, deliveries: true, stage: true },
      });
      if (!d?.deliveryAddress?.trim() || d.stage.kind !== "OPEN") return;
      // Адрес без даты остаётся неназначенной доставкой, а не выдуманным рейсом на сегодня.
      const kinds = [
        ...(d.pickupAt ? ["PICKUP" as const] : []),
        ...(d.deliveryAt || !d.pickupAt ? ["DELIVERY" as const] : []),
      ];
      for (const kind of kinds) {
        const existing = d.deliveries.find((x) => x.kind === kind);
        if (existing) {
          if (
            existing.autoKey &&
            (existing.status === "NEW" || existing.status === "ASSIGNED")
          )
            await tx.delivery.update({
              where: { id: existing.id },
              data: {
                address: d.deliveryAddress,
                contact: [d.client.name, d.client.phone]
                  .filter(Boolean)
                  .join(" · "),
                plannedAt: kind === "PICKUP" ? d.pickupAt : d.deliveryAt,
              },
            });
          continue;
        }
        await tx.delivery.create({
          data: {
            autoKey: `${id}:${kind}`,
            dealId: id,
            kind,
            address: d.deliveryAddress,
            contact: [d.client.name, d.client.phone]
              .filter(Boolean)
              .join(" · "),
            plannedAt: kind === "PICKUP" ? d.pickupAt : d.deliveryAt,
            note: [d.itemName, d.itemBrand, d.itemColor]
              .filter(Boolean)
              .join(" · "),
          },
        });
      }
    });
}

export async function syncWorkshopTotal(
  tx: Prisma.TransactionClient,
  dealId: string,
) {
  const sum = await tx.workshopAllocation.aggregate({
    where: { dealId },
    _sum: { amount: true },
  });
  await tx.deal.update({
    where: { id: dealId },
    data: { contractorSum: sum._sum.amount ?? new Prisma.Decimal(0) },
  });
}
