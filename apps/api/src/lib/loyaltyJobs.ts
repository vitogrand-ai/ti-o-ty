/**
 * Ежедневные задачи программы лояльности:
 *  1. гасим просроченные партии бонусов (FIFO-остатки с истёкшим сроком);
 *  2. предупреждаем о скором сгорании — за 30 и за 7 дней;
 *  3. дарим баллы ко дню рождения за неделю до даты.
 *
 * Пока каналы «Диалогов» не подключены, напоминание — это задача менеджеру
 * (Task с привязкой к клиенту). Когда появится Telegram/WhatsApp-коннектор,
 * достаточно заменить создание задачи на отправку сообщения.
 */
import { prisma } from "../db";
import { readCareSettings } from "./customerCare";
import { log } from "./log";
import { credit, expireBatches, getLoyaltySettings } from "./loyalty";

/** Раз в сутки — этого достаточно для сроков, которые считаются в днях. */
const DAY_MS = 86_400_000;

/** Границы суток, на которые приходится дата (сравниваем без времени). */
function dayRange(date: Date): { gte: Date; lt: Date } {
  const gte = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  return { gte, lt: new Date(gte.getTime() + DAY_MS) };
}

/** Напоминания о сгорании: одна задача менеджеру на клиента и порог. */
async function remindAboutExpiry(): Promise<number> {
  if ((await readCareSettings()).enabled) return 0;
  const cfg = await getLoyaltySettings();
  if (!cfg.enabled) return 0;

  let created = 0;
  const now = new Date();

  for (const days of cfg.expiryWarnDays) {
    const target = dayRange(new Date(now.getTime() + days * DAY_MS));
    const batches = await prisma.loyaltyTxn.findMany({
      where: { remaining: { gt: 0 }, expiresAt: target },
      include: {
        account: { include: { client: { select: { id: true, name: true } } } },
      },
    });

    // Складываем партии одного клиента — предупреждаем одной задачей
    const byClient = new Map<string, { name: string; amount: number }>();
    for (const b of batches) {
      const client = b.account.client;
      const prev = byClient.get(client.id);
      byClient.set(client.id, {
        name: client.name,
        amount: (prev?.amount ?? 0) + b.remaining,
      });
    }

    for (const [clientId, info] of byClient) {
      const title = `Напомнить ${info.name}: через ${days} дн. сгорает ${info.amount} бонусов`;
      // Повторно не создаём: у клиента уже висит такое же напоминание
      const twin = await prisma.task.findFirst({
        where: { clientId, title, done: false },
        select: { id: true },
      });
      if (twin) continue;

      await prisma.task.create({
        data: {
          title,
          clientId,
          dueDate: new Date(),
        },
      });
      created++;
    }
  }
  return created;
}

/** Подарочные баллы ко дню рождения — за неделю до даты. */
async function giveBirthdayBonuses(): Promise<number> {
  const cfg = await getLoyaltySettings();
  if (!cfg.enabled || cfg.birthdayBonus <= 0) return 0;

  const target = new Date(Date.now() + 7 * DAY_MS);
  const month = target.getUTCMonth() + 1;
  const day = target.getUTCDate();

  // Дата рождения хранится с годом, поэтому сравниваем месяц и число в SQL
  const clients = await prisma.$queryRaw<{ id: string; name: string }[]>`
    SELECT c."id", c."name"
    FROM "Client" c
    JOIN "LoyaltyAccount" a ON a."clientId" = c."id"
    WHERE c."birthDate" IS NOT NULL
      AND EXTRACT(MONTH FROM c."birthDate") = ${month}
      AND EXTRACT(DAY FROM c."birthDate") = ${day}
  `;
  if (clients.length === 0) return 0;

  let given = 0;
  const yearAgo = new Date(Date.now() - 300 * DAY_MS);

  for (const client of clients) {
    const account = await prisma.loyaltyAccount.findUnique({
      where: { clientId: client.id },
    });
    if (!account) continue;

    // Один подарок в год: смотрим, не дарили ли недавно
    const already = await prisma.loyaltyTxn.findFirst({
      where: {
        accountId: account.id,
        type: "BIRTHDAY",
        createdAt: { gte: yearAgo },
      },
      select: { id: true },
    });
    if (already) continue;

    await credit(prisma, {
      accountId: account.id,
      type: "BIRTHDAY",
      amount: cfg.birthdayBonus,
      ttlDays: cfg.birthdayTtlDays,
      note: "Подарок ко дню рождения",
      cfg,
    });
    await prisma.task.create({
      data: {
        title: `Поздравить ${client.name} с днём рождения — начислено ${cfg.birthdayBonus} бонусов`,
        clientId: client.id,
        dueDate: new Date(),
      },
    });
    given++;
  }
  return given;
}

/** Один прогон всех задач лояльности. */
export async function runLoyaltyJobs(): Promise<void> {
  try {
    const expired = await expireBatches();
    const reminders = await remindAboutExpiry();
    const birthdays = await giveBirthdayBonuses();
    if (expired || reminders || birthdays) {
      log("info", {
        event: "loyaltyJobs",
        expired,
        reminders,
        birthdays,
      });
    }
  } catch (err) {
    // Упавшая джоба не должна ронять API — логируем и ждём следующего прогона
    log("error", {
      event: "loyaltyJobsFailed",
      err: String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
  }
}

/**
 * Запуск ежедневного цикла. Первый прогон — через минуту после старта,
 * чтобы не мешать подъёму API.
 */
export function startLoyaltyJobs(): void {
  setTimeout(() => {
    void runLoyaltyJobs();
    setInterval(() => void runLoyaltyJobs(), DAY_MS);
  }, 60_000).unref?.();
}
