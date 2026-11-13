/**
 * Сервис программы лояльности «Клуб Ти-О-Ту».
 *
 * Устройство: у клиента один бонусный счёт (LoyaltyAccount), все движения
 * пишутся в журнал LoyaltyTxn — append-only, ничего не редактируем и не
 * удаляем; исправление — новой операцией ADJUST. Начисления живут партиями:
 * у каждой начисляющей операции есть непотраченный остаток `remaining` и
 * дата сгорания `expiresAt`. Списание гасит партии по FIFO — сначала те,
 * что сгорят раньше, чтобы бонусы клиента не пропадали зря.
 *
 * Вся математика (ставки, пороги, лимит списания) — в @crmbase/shared.
 */
import {
  LOYALTY_DEFAULTS,
  type LoyaltyLevel,
  type LoyaltySettings,
  SETTING_KEYS,
  cashbackFor,
  expiryFrom,
  levelFor,
  loyaltySettings,
  makeReferralCode,
  normalizePhone,
} from "@crmbase/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../db";

/**
 * Операции, создающие партию бонусов (её можно потратить).
 * ADJUST входит сюда, потому что ручная корректировка «в плюс» — это тоже
 * начисление со своим сроком жизни.
 */
type CreditType =
  | "EARN"
  | "WELCOME"
  | "BIRTHDAY"
  | "REFERRAL"
  | "REVIEW"
  | "ADJUST";

type Tx = PrismaClient | Prisma.TransactionClient;

/** Параметры программы из настроек (с откатом на значения по умолчанию). */
export async function getLoyaltySettings(
  db: Tx = prisma,
): Promise<LoyaltySettings> {
  const row = await db.setting.findUnique({
    where: { key: SETTING_KEYS.loyalty },
  });
  if (!row) return LOYALTY_DEFAULTS;
  const parsed = loyaltySettings.safeParse(row.value);
  return parsed.success ? parsed.data : LOYALTY_DEFAULTS;
}

/** Свободный промокод участника (коллизии почти исключены, но проверяем). */
async function uniqueReferralCode(db: Tx): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = makeReferralCode();
    const busy = await db.loyaltyAccount.findUnique({
      where: { referralCode: code },
      select: { id: true },
    });
    if (!busy) return code;
  }
  // Практически недостижимо: запасной вариант с меткой времени
  return `TIO-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

/** Счёт клиента; создаётся при первом обращении (без приветственных баллов). */
export async function ensureAccount(clientId: string, db: Tx = prisma) {
  const existing = await db.loyaltyAccount.findUnique({ where: { clientId } });
  if (existing) return existing;
  return db.loyaltyAccount.create({
    data: { clientId, referralCode: await uniqueReferralCode(db) },
  });
}

/**
 * Начисление бонусов: пишет операцию-партию и поднимает баланс.
 * `spendDelta` — сколько денег клиент заплатил заказом (влияет на уровень).
 */
export async function credit(
  db: Tx,
  params: {
    accountId: string;
    type: CreditType;
    amount: number;
    ttlDays: number;
    dealId?: string | null;
    note?: string | null;
    author?: string | null;
    spendDelta?: number;
    cfg?: LoyaltySettings;
  },
) {
  const { accountId, type, amount, ttlDays } = params;
  const cfg = params.cfg ?? LOYALTY_DEFAULTS;
  if (amount <= 0 && !params.spendDelta) return null;

  const now = new Date();
  const txn =
    amount > 0
      ? await db.loyaltyTxn.create({
          data: {
            accountId,
            type,
            amount,
            remaining: amount,
            dealId: params.dealId ?? null,
            expiresAt: expiryFrom(now, ttlDays),
            note: params.note ?? null,
            author: params.author ?? null,
          },
        })
      : null;

  // Баланс и уровень держим на счёте — это кэш поверх журнала
  const account = await db.loyaltyAccount.findUniqueOrThrow({
    where: { id: accountId },
  });
  const lifetime =
    Number(account.lifetimeSpend) + Math.max(0, params.spendDelta ?? 0);
  await db.loyaltyAccount.update({
    where: { id: accountId },
    data: {
      balance: { increment: amount > 0 ? amount : 0 },
      lifetimeSpend: lifetime,
      level: levelFor(lifetime, cfg),
    },
  });
  return txn;
}

/**
 * Списание бонусов по FIFO: гасим партии, которые сгорят раньше.
 * Возвращает фактически списанную сумму (не больше баланса).
 */
export async function redeem(
  db: Tx,
  params: {
    accountId: string;
    amount: number;
    dealId?: string | null;
    note?: string | null;
    author?: string | null;
  },
): Promise<number> {
  const want = Math.floor(params.amount);
  if (want <= 0) return 0;

  const now = new Date();
  const batches = await db.loyaltyTxn.findMany({
    where: {
      accountId: params.accountId,
      remaining: { gt: 0 },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: [{ expiresAt: "asc" }, { createdAt: "asc" }],
  });

  let left = want;
  for (const b of batches) {
    if (left <= 0) break;
    const take = Math.min(b.remaining, left);
    await db.loyaltyTxn.update({
      where: { id: b.id },
      data: { remaining: b.remaining - take },
    });
    left -= take;
  }

  const spent = want - left;
  if (spent <= 0) return 0;

  await db.loyaltyTxn.create({
    data: {
      accountId: params.accountId,
      type: "REDEEM",
      amount: -spent,
      remaining: 0,
      dealId: params.dealId ?? null,
      note: params.note ?? null,
      author: params.author ?? null,
    },
  });
  await db.loyaltyAccount.update({
    where: { id: params.accountId },
    data: { balance: { decrement: spent } },
  });
  return spent;
}

/**
 * Гашение просроченных партий. Возвращает, сколько бонусов сгорело.
 * Вызывается ежедневной джобой; идемпотентно — партия гасится один раз.
 */
export async function expireBatches(db: Tx = prisma): Promise<number> {
  if (db === prisma) return prisma.$transaction((tx) => expireBatches(tx));
  const now = new Date();
  const stale = await db.loyaltyTxn.findMany({
    where: { remaining: { gt: 0 }, expiresAt: { lte: now } },
    select: { id: true, accountId: true, remaining: true },
  });
  if (stale.length === 0) return 0;

  const byAccount = new Map<string, number>();
  for (const b of stale) {
    const claimed = await db.loyaltyTxn.updateMany({
      where: { id: b.id, remaining: b.remaining },
      data: { remaining: 0 },
    });
    if (claimed.count === 1)
      byAccount.set(
        b.accountId,
        (byAccount.get(b.accountId) ?? 0) + b.remaining,
      );
  }

  for (const [accountId, amount] of byAccount) {
    await db.loyaltyTxn.create({
      data: {
        accountId,
        type: "EXPIRE",
        amount: -amount,
        remaining: 0,
        note: "Сгорание бонусов по сроку",
      },
    });
    await db.loyaltyAccount.update({
      where: { id: accountId },
      data: { balance: { decrement: amount } },
    });
  }
  return [...byAccount.values()].reduce((a, b) => a + b, 0);
}

/**
 * Кэшбэк за выданный заказ. Идемпотентно: одна EARN-операция на сделку
 * (защищено частичным уникальным индексом LoyaltyTxn_earn_per_deal).
 * База — оплаты деньгами, списанные бонусы кэшбэка не приносят.
 */
export async function awardForDeal(
  db: Tx,
  dealId: string,
): Promise<number | null> {
  if (db === prisma)
    return prisma.$transaction((tx) => awardForDeal(tx, dealId));
  const cfg = await getLoyaltySettings(db);
  if (!cfg.enabled) return null;

  const deal = await db.deal.findUnique({
    where: { id: dealId },
    select: { id: true, clientId: true, amount: true, payments: true },
  });
  if (!deal) return null;

  const already = await db.loyaltyTxn.findFirst({
    where: { dealId, type: "EARN" },
    select: { id: true },
  });
  if (already) return null;

  const account = await ensureAccount(deal.clientId, db);

  // Только живые деньги: бонусные оплаты в базу кэшбэка не входят
  const redeemed = deal.payments
    .filter((p) => p.method === "BONUS")
    .reduce((acc, p) => acc + Number(p.amount), 0);
  const paidMoney = Math.max(0, Number(deal.amount) - redeemed);
  if (paidMoney <= 0) return null;

  const lifetime = Number(account.lifetimeSpend) + paidMoney;
  const level = levelFor(lifetime, cfg) as LoyaltyLevel;
  const bonus = cashbackFor(paidMoney, level, cfg);

  await credit(db, {
    accountId: account.id,
    type: "EARN",
    amount: bonus,
    ttlDays: cfg.ttlDays,
    dealId,
    note: "Кэшбэк за выданный заказ",
    spendDelta: paidMoney,
    cfg,
  });

  await rewardInviter(db, account.id, dealId, cfg);
  return bonus;
}

/**
 * Вознаграждение пригласившему — после того как приглашённый забрал первый
 * заказ (иначе бонусы можно было бы намайнить пустыми регистрациями).
 * Один раз на приглашённого: отмечаем `referralRewardedAt`.
 */
async function rewardInviter(
  db: Tx,
  inviteeAccountId: string,
  dealId: string,
  cfg: LoyaltySettings,
): Promise<void> {
  if (cfg.referralInviter <= 0) return;

  const invitee = await db.loyaltyAccount.findUnique({
    where: { id: inviteeAccountId },
    select: {
      id: true,
      referredById: true,
      referralRewardedAt: true,
      client: { select: { name: true } },
    },
  });
  if (!invitee?.referredById || invitee.referralRewardedAt) return;

  await db.loyaltyAccount.update({
    where: { id: invitee.id },
    data: { referralRewardedAt: new Date() },
  });
  await credit(db, {
    accountId: invitee.referredById,
    type: "REFERRAL",
    amount: cfg.referralInviter,
    ttlDays: cfg.ttlDays,
    dealId,
    note: `За приглашённого клиента: ${invitee.client.name}`,
    cfg,
  });
}

/**
 * Сторно кэшбэка, если сделку вернули из успешного этапа.
 * Партию не удаляем (журнал неизменяем) — гасим остаток и пишем ADJUST.
 */
export async function revokeForDeal(db: Tx, dealId: string): Promise<void> {
  const earn = await db.loyaltyTxn.findFirst({
    where: { dealId, type: "EARN" },
  });
  if (!earn) return;

  const cfg = await getLoyaltySettings(db);
  const account = await db.loyaltyAccount.findUniqueOrThrow({
    where: { id: earn.accountId },
  });

  // Возвращаем только то, что клиент ещё не потратил
  const unspent = earn.remaining;
  const deal = await db.deal.findUnique({
    where: { id: dealId },
    select: { payments: true },
  });
  const paidMoney = (deal?.payments ?? [])
    .filter((p) => p.method !== "BONUS")
    .reduce((acc, p) => acc + Number(p.amount), 0);

  await db.loyaltyTxn.update({
    where: { id: earn.id },
    data: { remaining: 0 },
  });
  await db.loyaltyTxn.create({
    data: {
      accountId: earn.accountId,
      type: "ADJUST",
      amount: -unspent,
      remaining: 0,
      dealId,
      note: "Сторно кэшбэка: заказ вернули в работу",
    },
  });

  const lifetime = Math.max(0, Number(account.lifetimeSpend) - paidMoney);
  await db.loyaltyAccount.update({
    where: { id: earn.accountId },
    data: {
      balance: { decrement: unspent },
      lifetimeSpend: lifetime,
      level: levelFor(lifetime, cfg),
    },
  });
}

/** Ответ привязки пригласившего: либо начислили, либо понятная причина. */
export type InviterLinkResult =
  | {
      ok: true;
      inviter: { id: string; name: string };
      awarded: number;
      discountPct: number;
    }
  | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * «Привёл друг» по номеру телефона: админ вписывает в карточку клиента
 * телефон того, кто его привёл. Пригласившему сразу уходят реферальные
 * бонусы, приглашённому — скидка на первый заказ.
 *
 * Одна точка для двух мест: подключения к программе (номер вводят сразу при
 * первом визите) и отдельной кнопки в карточке уже подключённого клиента.
 * Начисляем сразу, а не после первого заказа: операцию проводит админ руками,
 * накрутить её со стороны клиента нельзя.
 */
export async function linkInviterByPhone(
  db: Tx,
  params: {
    /** Приглашённый: чья это карточка */
    clientId: string;
    clientName: string;
    /** Нормализованный телефон самого клиента — свой номер вписать нельзя */
    clientPhoneNorm: string | null;
    /** Счёт приглашённого (уже создан) */
    accountId: string;
    phone: string;
    cfg: LoyaltySettings;
    author?: string | null;
  },
): Promise<InviterLinkResult> {
  const phoneNorm = normalizePhone(params.phone);
  if (!phoneNorm)
    return { ok: false, status: 400, error: "Проверьте номер телефона" };
  if (params.clientPhoneNorm && params.clientPhoneNorm === phoneNorm)
    return { ok: false, status: 409, error: "Это номер самого клиента" };

  const inviter = await db.client.findFirst({
    where: { phoneNorm },
    select: { id: true, name: true },
  });
  if (!inviter)
    return {
      ok: false,
      status: 404,
      error: "Клиента с таким номером нет в базе",
    };
  if (inviter.id === params.clientId)
    return { ok: false, status: 409, error: "Это номер самого клиента" };

  const account = await db.loyaltyAccount.findUnique({
    where: { id: params.accountId },
    select: { id: true, referredById: true },
  });
  if (!account)
    return { ok: false, status: 409, error: "Клиент не в программе" };
  if (account.referredById)
    return { ok: false, status: 409, error: "Пригласивший уже указан" };

  const cfg = params.cfg;
  // Пригласивший мог сам ещё не быть в программе — заводим ему счёт
  const inviterAccount = await ensureAccount(inviter.id, db);
  const linked = await db.loyaltyAccount.updateMany({
    where: { id: account.id, referredById: null },
    data: {
      referredById: inviterAccount.id,
      inviteDiscountPct: Math.round(cfg.referralInviteeDiscountPct),
      referralRewardedAt: new Date(),
    },
  });
  if (linked.count !== 1)
    return { ok: false, status: 409, error: "Пригласивший уже указан" };
  if (cfg.referralInviter > 0) {
    await credit(db, {
      accountId: inviterAccount.id,
      type: "REFERRAL",
      amount: cfg.referralInviter,
      ttlDays: cfg.ttlDays,
      note: `За приглашённого клиента: ${params.clientName}`,
      author: params.author ?? null,
      cfg,
    });
  }

  return {
    ok: true,
    inviter: { id: inviter.id, name: inviter.name },
    awarded: cfg.referralInviter,
    discountPct: Math.round(cfg.referralInviteeDiscountPct),
  };
}

/**
 * Непогашенная скидка приглашённого на первый заказ.
 * Возвращает процент, если клиент пришёл по промокоду и ещё им не пользовался.
 */
export async function pendingInviteDiscount(
  db: Tx,
  clientId: string,
): Promise<{ accountId: string; pct: number } | null> {
  const cfg = await getLoyaltySettings(db);
  if (!cfg.enabled) return null;

  const account = await db.loyaltyAccount.findUnique({
    where: { clientId },
    select: {
      id: true,
      inviteDiscountPct: true,
      inviteDiscountUsedAt: true,
    },
  });
  if (!account || account.inviteDiscountUsedAt) return null;
  if (account.inviteDiscountPct <= 0) return null;
  return { accountId: account.id, pct: account.inviteDiscountPct };
}

/** Отметить скидку приглашённого использованной — она одна на клиента. */
export async function useInviteDiscount(
  db: Tx,
  accountId: string,
  dealId: string,
): Promise<void> {
  await db.loyaltyAccount.update({
    where: { id: accountId },
    data: { inviteDiscountUsedAt: new Date(), inviteDiscountDealId: dealId },
  });
}
