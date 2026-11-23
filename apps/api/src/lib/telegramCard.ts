import { join } from "node:path";
import { prisma } from "../db";
import { readCompany } from "./settings";
import {
  sendTelegram,
  sendTelegramFiles,
  telegramConfigured,
} from "../connectors/telegram";

/** Одна автоматическая отправка после завершения заказа. Повтор — только кнопкой. */
export async function sendOrderCard(
  dealId: string,
  manual = false,
): Promise<{ sent: number; skipped?: string }> {
  if (!telegramConfigured())
    return { sent: 0, skipped: "Telegram-бот не настроен" };
  const company = await readCompany();
  const chatId =
    company.telegramGroupChatId?.trim() || process.env.TELEGRAM_GROUP_CHAT_ID;
  if (!chatId)
    return {
      sent: 0,
      skipped: "Укажите ID рабочей группы в настройках компании",
    };
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true,
      number: true,
      readyAt: true,
      items: {
        select: {
          itemName: true,
          itemBrand: true,
          itemColor: true,
          product: { select: { name: true } },
        },
      },
      attachments: {
        where: {
          kind: { in: ["BEFORE", "AFTER"] },
          mime: { startsWith: "image/" },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!deal) return { sent: 0, skipped: "Заказ не найден" };
  if (!deal.attachments.length)
    return { sent: 0, skipped: "Добавьте фото до или после" };
  if (
    !manual &&
    (!deal.attachments.some((a) => a.kind === "BEFORE") ||
      !deal.attachments.some((a) => a.kind === "AFTER"))
  )
    return { sent: 0, skipped: "Нет полного комплекта до и после" };
  const key = "telegram-card:" + dealId;
  const previous = await prisma.setting.findUnique({ where: { key } });
  const state = previous?.value as { status?: string } | undefined;
  if (state?.status === "SENDING" || (!manual && previous))
    return {
      sent: 0,
      skipped: "Карточка уже отправлена или ожидает ручного повтора",
    };
  if (!previous) {
    try {
      await prisma.setting.create({
        data: { key, value: { status: "SENDING" } },
      });
    } catch {
      return { sent: 0, skipped: "Карточка уже отправляется" };
    }
  } else {
    const claim = await prisma.setting.updateMany({
      where: { key, value: { path: ["status"], not: "SENDING" } },
      data: { value: { status: "SENDING" } },
    });
    if (!claim.count) return { sent: 0, skipped: "Карточка уже отправляется" };
  }
  try {
    const base = (
      process.env.PUBLIC_CRM_URL ||
      process.env.PUBLIC_API_URL ||
      "https://tiocrm.ru"
    ).replace(/\/$/, "");
    const rows = deal.items.map((i) =>
      [
        [i.itemName, i.itemBrand, i.itemColor].filter(Boolean).join(", "),
        i.product.name,
      ]
        .filter(Boolean)
        .join(" — "),
    );
    const caption = [
      "Заказ № " + deal.number,
      ...rows,
      "Готовность: " +
        (deal.readyAt
          ? deal.readyAt.toLocaleDateString("ru-RU", {
              timeZone: "Europe/Moscow",
            })
          : "согласуется"),
      base + "/deals?open=" + encodeURIComponent(deal.id),
    ]
      .join("\n")
      .slice(0, 4000);
    const groups = new Map<string, typeof deal.attachments>();
    for (const a of deal.attachments) {
      const label =
        (a.kind === "BEFORE" ? "До" : "После") +
        " · " +
        (a.itemLabel || "Заказ");
      groups.set(label, [...(groups.get(label) ?? []), a]);
    }
    // Проверяем весь комплект до первого сообщения: неполная карточка не уходит.
    const batches = [];
    for (const [label, attachments] of groups) {
      const files = [];
      for (const a of attachments) {
        const file = Bun.file(join(process.cwd(), "uploads", "deals", a.path));
        if (!(await file.exists()))
          throw new Error("Один из файлов отсутствует на диске");
        files.push({
          blob: new Blob([await file.arrayBuffer()], { type: a.mime }),
          name: a.name,
          isImage: false,
        });
      }
      batches.push({ label, files });
    }
    await sendTelegram(chatId, caption);
    let sent = 0;
    for (const batch of batches)
      sent += await sendTelegramFiles(
        chatId,
        batch.files,
        "Заказ № " + deal.number + " · " + batch.label,
        true,
      );
    await prisma.setting.update({
      where: { key },
      data: { value: { status: "SENT", sent, at: new Date().toISOString() } },
    });
    return { sent };
  } catch (error) {
    await prisma.setting.update({
      where: { key },
      data: { value: { status: "FAILED", at: new Date().toISOString() } },
    });
    throw error;
  }
}
