/**
 * Программа лояльности «Клуб Ти-О-Ту»: бонусные счета клиентов, списание в
 * счёт заказа, рефералы, ручные корректировки и параметры программы.
 *
 * Списание проводится двойной записью в одной транзакции БД:
 * Payment(method: BONUS) + LoyaltyTxn(REDEEM). Благодаря этому суммы сделки
 * (paidTotal/dueTotal) считаются как раньше, а базой кэшбэка остаются только
 * оплаты живыми деньгами.
 */
import {
  LOYALTY_LEVEL_LABELS,
  type LoyaltyLevel,
  SETTING_KEYS,
  dealAmount,
  loyaltyAdjustInput,
  loyaltyJoinInput,
  loyaltyRedeemInput,
  loyaltyReferralInput,
  loyaltyReviewInput,
  loyaltySettings,
  careRedeemLimit,
  isCareCleaning,
  paidTotal,
  subtotalOf,
  nextLevelProgress,
  npsInput,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AuthUser } from "../auth";
import {
  requireAuth,
  requireManager,
  requireRole,
  requireStaff,
} from "../auth";
import { prisma } from "../db";
import {
  credit,
  ensureAccount,
  expireBatches,
  getLoyaltySettings,
  linkInviterByPhone,
  redeem,
} from "../lib/loyalty";
import { serialize } from "../lib/serialize";

export const loyalty = new Hono();

loyalty.use("*", requireAuth, requireStaff);
loyalty.post(
  "/welcome",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator(
    "json",
    z.object({
      clientId: z.string().min(1),
      amount: z.number().int().min(1).max(1000000),
    }),
  ),
  async (c) => {
    const { clientId, amount } = c.req.valid("json");
    const cfg = await getLoyaltySettings();
    if (!cfg.enabled) return c.json({ error: "Программа выключена" }, 409);
    const result = await prisma.$transaction(async (tx) => {
      const account = await ensureAccount(clientId, tx);
      if (
        await tx.loyaltyTxn.findFirst({
          where: { accountId: account.id, type: "WELCOME" },
        })
      )
        return false;
      await credit(tx, {
        accountId: account.id,
        type: "WELCOME",
        amount,
        ttlDays: cfg.welcomeTtlDays,
        note: "Приветственные бонусы",
        author: c.get("user").name,
        cfg,
      });
      return true;
    });
    return result
      ? c.json({ amount })
      : c.json({ error: "Приветственные бонусы уже начислены" }, 409);
  },
);

/** Сводка по счёту клиента: баланс, уровень, прогресс, история. */
loyalty.get("/accounts/:clientId", async (c) => {
  const clientId = c.req.param("clientId");
  const cfg = await getLoyaltySettings();
  const account = await prisma.loyaltyAccount.findUnique({
    where: { clientId },
    include: {
      txns: { orderBy: { createdAt: "desc" }, take: 100 },
      referredBy: { select: { referralCode: true, clientId: true } },
    },
  });
  if (!account) return c.json({ enrolled: false, settings: cfg });

  const lifetime = Number(account.lifetimeSpend);
  const level = account.level as LoyaltyLevel;
  // Ближайшая партия к сгоранию — о ней предупреждаем клиента
  const nextExpiry = await prisma.loyaltyTxn.findFirst({
    where: {
      accountId: account.id,
      remaining: { gt: 0 },
      expiresAt: { gt: new Date() },
    },
    orderBy: { expiresAt: "asc" },
    select: { remaining: true, expiresAt: true },
  });

  return c.json(
    serialize({
      enrolled: true,
      account,
      levelLabel: LOYALTY_LEVEL_LABELS[level] ?? level,
      progress: nextLevelProgress(lifetime, cfg),
      // Ставка кэшбэка единая для всех — уровень на неё не влияет
      rate: cfg.cashbackPct,
      nextExpiry,
      settings: cfg,
    }),
  );
});

/**
 * Подключение сорвалось внутри транзакции (например, телефон пригласившего
 * не нашёлся). Исключение откатывает всё разом — клиент не остаётся
 * наполовину подключённым.
 */
class JoinFailed extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

/** Вступление в программу: счёт, телефон пригласившего, приветственные баллы. */
loyalty.post("/accounts", zValidator("json", loyaltyJoinInput), async (c) => {
  const { clientId, referralCode, inviterPhone, welcomeBonus } =
    c.req.valid("json");
  const user = c.get("user") as AuthUser | undefined;
  const cfg = await getLoyaltySettings();
  // Приветственные баллы вписывает админ (пресет или своя сумма);
  // не указал — берём значение из настроек программы.
  const welcome = welcomeBonus ?? cfg.welcomeBonus;

  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, name: true, phoneNorm: true },
  });
  if (!client) return c.json({ error: "Клиент не найден" }, 404);

  const existing = await prisma.loyaltyAccount.findUnique({
    where: { clientId },
  });
  if (existing) return c.json({ error: "Клиент уже в программе" }, 409);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const account = await ensureAccount(clientId, tx);

      // Приветственные баллы — один раз на клиента
      if (welcome > 0) {
        await credit(tx, {
          accountId: account.id,
          type: "WELCOME",
          amount: welcome,
          ttlDays: cfg.welcomeTtlDays,
          note: "Приветственные баллы",
          author: user?.name ?? null,
          cfg,
        });
      }

      // Основной способ «привёл друг» — телефон пригласившего: админ
      // спрашивает номер при первом визите и вписывает его прямо здесь.
      // Номер не нашёлся — не подключаем вовсе, чтобы админ его поправил:
      // исключение откатывает всю транзакцию.
      const phone = (inviterPhone ?? "").trim();
      if (phone) {
        const linked = await linkInviterByPhone(tx, {
          clientId,
          clientName: client.name,
          clientPhoneNorm: client.phoneNorm,
          accountId: account.id,
          phone,
          cfg,
          author: user?.name ?? null,
        });
        if (!linked.ok) throw new JoinFailed(linked.status, linked.error);
      }

      // Реферальный промокод: приглашённому — скидка на первый заказ,
      // пригласившему — бонусы после того, как друг заберёт этот заказ.
      const code = (referralCode ?? "").trim().toUpperCase();
      if (code) {
        const inviter = await tx.loyaltyAccount.findFirst({
          where: {
            OR: [{ referralCode: code }, { referralAliases: { has: code } }],
          },
          include: { client: { select: { phoneNorm: true } } },
        });
        const selfInvite =
          inviter &&
          (inviter.clientId === clientId ||
            (!!client.phoneNorm &&
              inviter.client.phoneNorm === client.phoneNorm));
        if (inviter && !selfInvite) {
          await tx.loyaltyAccount.update({
            where: { id: account.id },
            data: {
              referredById: inviter.id,
              // Скидка ждёт первого заказа и списывается в нём автоматически
              inviteDiscountPct: Math.round(cfg.referralInviteeDiscountPct),
            },
          });
        }
      }

      return tx.loyaltyAccount.findUniqueOrThrow({ where: { id: account.id } });
    });

    return c.json(serialize(result), 201);
  } catch (err) {
    if (err instanceof JoinFailed)
      return c.json({ error: err.message }, err.status);
    throw err;
  }
});

/** Списание бонусов в счёт заказа (двойная запись: Payment + LoyaltyTxn). */
loyalty.post("/redeem", zValidator("json", loyaltyRedeemInput), async (c) => {
  const { dealId, amount, cleaningBase } = c.req.valid("json");
  const user = c.get("user") as AuthUser | undefined;
  const cfg = await getLoyaltySettings();
  if (!cfg.enabled)
    return c.json({ error: "Программа лояльности выключена" }, 409);
  const existing = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { id: true },
  });
  if (!existing) return c.json({ error: "Заказ не найден" }, 404);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Deal" WHERE "id" = ${dealId} FOR UPDATE`;
    const deal = await tx.deal.findUniqueOrThrow({
      where: { id: dealId },
      include: {
        items: { include: { product: { include: { category: true } } } },
        payments: true,
      },
    });
    const account = await tx.loyaltyAccount.findUnique({
      where: { clientId: deal.clientId },
    });
    if (!account) return { error: "Клиент не в программе" };
    await tx.$queryRaw`SELECT "id" FROM "LoyaltyAccount" WHERE "id" = ${account.id} FOR UPDATE`;
    const fresh = await tx.loyaltyAccount.findUniqueOrThrow({
      where: { id: account.id },
    });
    const items = deal.items.map((i) => ({ lineTotal: Number(i.lineTotal) }));
    const total = dealAmount(items, Number(deal.discount), Number(deal.amount));
    const subtotal = items.length ? subtotalOf(items) : Number(deal.amount);
    const cleaningSubtotal = deal.items.length
      ? subtotalOf(
          deal.items
            .filter((i) =>
              isCareCleaning(i.product.category, cfg.cleaningCategoryIds),
            )
            .map((i) => ({ lineTotal: Number(i.lineTotal) })),
        )
      : deal.workCategory === "Химчистка"
        ? subtotal
        : 0;
    const payments = deal.payments.map((p) => ({ amount: Number(p.amount) }));
    const bonusPaid = paidTotal(
      deal.payments
        .filter((p) => p.method === "BONUS")
        .map((p) => ({ amount: Number(p.amount) })),
    );
    const limit = careRedeemLimit({
      total,
      subtotal,
      cleaningSubtotal,
      discount: Number(deal.discount),
      balance: fresh.balance,
      paid: paidTotal(payments),
      bonusPaid,
      settings: cfg,
      manualBase: cleaningBase,
    });
    if (limit.needsManualBase)
      return {
        error:
          "Укажите согласованную стоимость химчистки после скидки. Общее правило распределения скидки ещё не выбрано.",
      };
    if (amount > limit.limit)
      return {
        error: `Списать можно не больше ${limit.limit} бонусов: до ${Math.min(50, cfg.redeemCapPct)}% стоимости химчистки, с учётом прежних списаний и остатка оплаты.`,
      };
    const note = `Оплата заказа №${deal.number}; база химчистки после скидки ${limit.base} ₽`;
    const done = await redeem(tx, {
      accountId: account.id,
      amount,
      dealId,
      note,
      author: user?.name ?? null,
    });
    if (done > 0)
      await tx.payment.create({
        data: { dealId, amount: done, method: "BONUS", note },
      });
    return { redeemed: done };
  });
  return c.json(result, "error" in result ? 409 : 200);
});

/**
 * Бонусы за оставленный отзыв. Начисляет менеджер, когда отзыв реально
 * появился: автоматически это не проверить, а журнал хранит, кто провёл.
 */
loyalty.post("/review", zValidator("json", loyaltyReviewInput), async (c) => {
  const { clientId, amount, note } = c.req.valid("json");
  const user = c.get("user") as AuthUser | undefined;
  const cfg = await getLoyaltySettings();
  if (!cfg.enabled)
    return c.json({ error: "Программа лояльности выключена" }, 409);

  const account = await prisma.loyaltyAccount.findUnique({
    where: { clientId },
  });
  if (!account) return c.json({ error: "Клиент не в программе" }, 409);

  const bonus = amount ?? cfg.reviewBonus;
  if (bonus <= 0) return c.json({ error: "Бонус за отзыв не настроен" }, 409);

  await credit(prisma, {
    accountId: account.id,
    type: "REVIEW",
    amount: bonus,
    ttlDays: cfg.ttlDays,
    note: note?.trim() || "Бонусы за отзыв",
    author: user?.name ?? null,
    cfg,
  });

  const fresh = await prisma.loyaltyAccount.findUniqueOrThrow({
    where: { id: account.id },
  });
  return c.json(serialize(fresh));
});

/**
 * «Привёл друг»: админ вписывает в карточку клиента телефон того, кто его
 * привёл (доработка 6, п. 6). Пригласившему сразу уходят реферальные бонусы,
 * клиенту — скидка на первый заказ. Промокод остаётся вторым способом: он
 * работает, когда друга в базе ещё нет.
 *
 * Начисляем сразу, а не после первого заказа: операцию проводит админ руками
 * и по конкретному звонку, накрутить её со стороны клиента нельзя.
 */
loyalty.post(
  "/referral",
  zValidator("json", loyaltyReferralInput),
  async (c) => {
    const { clientId, phone } = c.req.valid("json");
    const user = c.get("user") as AuthUser | undefined;
    const cfg = await getLoyaltySettings();
    if (!cfg.enabled)
      return c.json({ error: "Программа лояльности выключена" }, 409);

    const client = await prisma.client.findUnique({
      where: { id: clientId },
      select: { id: true, name: true, phoneNorm: true },
    });
    if (!client) return c.json({ error: "Клиент не найден" }, 404);

    const account = await prisma.loyaltyAccount.findUnique({
      where: { clientId },
      select: { id: true },
    });
    if (!account) return c.json({ error: "Клиент не в программе" }, 409);

    const linked = await prisma.$transaction((tx) =>
      linkInviterByPhone(tx, {
        clientId,
        clientName: client.name,
        clientPhoneNorm: client.phoneNorm,
        accountId: account.id,
        phone,
        cfg,
        author: user?.name ?? null,
      }),
    );
    if (!linked.ok) return c.json({ error: linked.error }, linked.status);

    const fresh = await prisma.loyaltyAccount.findUniqueOrThrow({
      where: { id: account.id },
      include: { referredBy: { select: { clientId: true } } },
    });
    return c.json(
      serialize({
        account: fresh,
        inviter: linked.inviter,
        awarded: linked.awarded,
        discountPct: linked.discountPct,
      }),
    );
  },
);

/** Ручная корректировка баланса — только руководство. */
loyalty.post(
  "/adjust",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", loyaltyAdjustInput),
  async (c) => {
    const { clientId, amount, note } = c.req.valid("json");
    const user = c.get("user") as AuthUser | undefined;
    const cfg = await getLoyaltySettings();

    const account = await prisma.loyaltyAccount.findUnique({
      where: { clientId },
    });
    if (!account) return c.json({ error: "Клиент не в программе" }, 409);
    if (amount < 0 && account.balance + amount < 0)
      return c.json({ error: "Баланс не может уйти в минус" }, 409);

    await prisma.$transaction(async (tx) => {
      if (amount > 0) {
        await credit(tx, {
          accountId: account.id,
          type: "ADJUST",
          amount,
          ttlDays: cfg.ttlDays,
          note,
          author: user?.name ?? null,
          cfg,
        });
      } else {
        await redeem(tx, {
          accountId: account.id,
          amount: -amount,
          note,
          author: user?.name ?? null,
        });
        // Списание через redeem пишет REDEEM — помечаем как корректировку
        const last = await tx.loyaltyTxn.findFirst({
          where: { accountId: account.id, type: "REDEEM" },
          orderBy: { createdAt: "desc" },
        });
        if (last)
          await tx.loyaltyTxn.update({
            where: { id: last.id },
            data: { type: "ADJUST" },
          });
      }
    });

    const fresh = await prisma.loyaltyAccount.findUniqueOrThrow({
      where: { id: account.id },
    });
    return c.json(serialize(fresh));
  },
);

/** Оценка NPS от клиента (0–10) — пишем в карточку. */
loyalty.post("/nps", zValidator("json", npsInput), async (c) => {
  const { clientId, score } = c.req.valid("json");
  const updated = await prisma.client.update({
    where: { id: clientId },
    data: { npsScore: score, npsAt: new Date() },
    select: { id: true, npsScore: true, npsAt: true },
  });
  return c.json(serialize(updated));
});

/** Погасить просроченные партии (ручной запуск ежедневной джобы). */
loyalty.post("/expire", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  const burned = await expireBatches();
  return c.json({ expired: burned });
});

/** Сводка по программе для дашборда: участники, начислено, списано, сгорело. */
loyalty.get("/summary", requireManager, async (c) => {
  const [accounts, byType, npsRows] = await Promise.all([
    prisma.loyaltyAccount.findMany({
      select: { balance: true, level: true },
    }),
    prisma.loyaltyTxn.groupBy({ by: ["type"], _sum: { amount: true } }),
    prisma.client.findMany({
      where: { npsScore: { not: null } },
      select: { npsScore: true },
    }),
  ]);

  const sum = (t: string) =>
    Math.abs(Number(byType.find((r) => r.type === t)?._sum.amount ?? 0));
  const earned =
    sum("EARN") +
    sum("WELCOME") +
    sum("BIRTHDAY") +
    sum("REFERRAL") +
    sum("REVIEW");
  const redeemed = sum("REDEEM");
  const expired = sum("EXPIRE");

  const byLevel: Record<string, number> = { START: 0, TITAN: 0 };
  for (const a of accounts) byLevel[a.level] = (byLevel[a.level] ?? 0) + 1;

  return c.json({
    members: accounts.length,
    balanceTotal: accounts.reduce((acc, a) => acc + a.balance, 0),
    byLevel,
    earned,
    redeemed,
    expired,
    // Доля начисленного, которую клиенты реально потратили
    redemptionRate: earned > 0 ? Math.round((redeemed / earned) * 100) : 0,
    npsScores: npsRows.map((r) => r.npsScore as number),
  });
});

/** Параметры программы (проценты, пороги, подарки) — только руководство. */
loyalty.get("/settings", requireManager, async (c) => {
  return c.json(await getLoyaltySettings());
});

loyalty.put(
  "/settings",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", loyaltySettings),
  async (c) => {
    const value = c.req.valid("json");
    await prisma.setting.upsert({
      where: { key: SETTING_KEYS.loyalty },
      create: { key: SETTING_KEYS.loyalty, value },
      update: { value },
    });
    return c.json(value);
  },
);
