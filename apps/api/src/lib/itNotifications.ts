import { prisma } from "../db";
import { log } from "./log";

/** Уведомления остаются внутри CRM и не отправляют сообщения в мессенджеры. */
export async function notifyItTicket(
  ticketId: string,
  kind: "resolved" | "aiDone" | "aiFailed",
) {
  try {
    const ticket = await prisma.itTicket.findUnique({
      where: { id: ticketId },
      select: { number: true, authorId: true, updatedAt: true },
    });
    if (!ticket) return;
    const users =
      kind === "resolved"
        ? [{ id: ticket.authorId }]
        : await prisma.user.findMany({
            where: { active: true, role: "ADMIN" },
            select: { id: true },
          });
    const title =
      kind === "resolved"
        ? "IT-заявка решена"
        : kind === "aiDone"
          ? "Результат ИИ готов к проверке"
          : "Исполнитель IT-заявки сообщил об ошибке";
    await prisma.staffNotification.createMany({
      data: users.map((user) => ({
        userId: user.id,
        kind: "IT_TICKET",
        title,
        text: `Откройте раздел «Заявки в IT»: заявка №${ticket.number}.`,
        key: `it:${ticketId}:${kind}:${ticket.updatedAt.toISOString()}:${user.id}`,
      })),
      skipDuplicates: true,
    });
  } catch {
    log("error", { event: "itTicketNotificationFailed", kind });
  }
}
