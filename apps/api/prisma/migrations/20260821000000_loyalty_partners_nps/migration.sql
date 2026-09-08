-- Программа лояльности «Клуб Ти-О-Ту», справочник партнёров (коллабы и цеха),
-- NPS и кросс-маркетинг в карточке клиента, поля изделия в заказе.

-- ── Перечисления ────────────────────────────────────────────────────────
ALTER TYPE "PaymentMethod" ADD VALUE 'BONUS';

CREATE TYPE "LoyaltyTxnType" AS ENUM ('EARN', 'REDEEM', 'EXPIRE', 'WELCOME', 'BIRTHDAY', 'REFERRAL', 'ADJUST');
CREATE TYPE "PartnerKind" AS ENUM ('COLLAB', 'WORKSHOP');

-- ── Партнёры ────────────────────────────────────────────────────────────
CREATE TABLE "Partner" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PartnerKind" NOT NULL DEFAULT 'COLLAB',
    "isOwn" BOOLEAN NOT NULL DEFAULT false,
    "contact" TEXT,
    "phone" TEXT,
    "phoneNorm" TEXT,
    "email" TEXT,
    "address" TEXT,
    "promoCode" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Partner_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Partner_promoCode_key" ON "Partner"("promoCode");
CREATE INDEX "Partner_kind_active_idx" ON "Partner"("kind", "active");
CREATE INDEX "Partner_phoneNorm_idx" ON "Partner"("phoneNorm");

-- ── Бонусные счета ──────────────────────────────────────────────────────
CREATE TABLE "LoyaltyAccount" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "lifetimeSpend" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "level" TEXT NOT NULL DEFAULT 'START',
    "referralCode" TEXT NOT NULL,
    "referredById" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LoyaltyAccount_clientId_key" ON "LoyaltyAccount"("clientId");
CREATE UNIQUE INDEX "LoyaltyAccount_referralCode_key" ON "LoyaltyAccount"("referralCode");
CREATE INDEX "LoyaltyAccount_level_idx" ON "LoyaltyAccount"("level");
CREATE INDEX "LoyaltyAccount_referredById_idx" ON "LoyaltyAccount"("referredById");

-- ── Журнал бонусных операций (append-only) ──────────────────────────────
CREATE TABLE "LoyaltyTxn" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "type" "LoyaltyTxnType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "remaining" INTEGER NOT NULL DEFAULT 0,
    "dealId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "note" TEXT,
    "author" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyTxn_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LoyaltyTxn_accountId_createdAt_idx" ON "LoyaltyTxn"("accountId", "createdAt");
CREATE INDEX "LoyaltyTxn_expiresAt_idx" ON "LoyaltyTxn"("expiresAt");
CREATE INDEX "LoyaltyTxn_dealId_idx" ON "LoyaltyTxn"("dealId");

-- Идемпотентность: одно начисление кэшбэка на сделку
CREATE UNIQUE INDEX "LoyaltyTxn_earn_per_deal" ON "LoyaltyTxn"("dealId") WHERE "type" = 'EARN';

-- ── Клиент: дата рождения, NPS, кросс-маркетинг ─────────────────────────
ALTER TABLE "Client" ADD COLUMN "birthDate" TIMESTAMP(3);
ALTER TABLE "Client" ADD COLUMN "npsScore" INTEGER;
ALTER TABLE "Client" ADD COLUMN "npsAt" TIMESTAMP(3);
ALTER TABLE "Client" ADD COLUMN "referrerId" TEXT;
CREATE INDEX "Client_referrerId_idx" ON "Client"("referrerId");

-- ── Заказ: изделие и цех ────────────────────────────────────────────────
ALTER TABLE "Deal" ADD COLUMN "itemColor" TEXT;
ALTER TABLE "Deal" ADD COLUMN "itemBrand" TEXT;
ALTER TABLE "Deal" ADD COLUMN "ownWorkshop" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Deal" ADD COLUMN "workshopId" TEXT;
CREATE INDEX "Deal_workshopId_idx" ON "Deal"("workshopId");

ALTER TABLE "DealItem" ADD COLUMN "note" TEXT;

-- ── Внешние ключи ───────────────────────────────────────────────────────
ALTER TABLE "Client" ADD CONSTRAINT "Client_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_workshopId_fkey" FOREIGN KEY ("workshopId") REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LoyaltyAccount" ADD CONSTRAINT "LoyaltyAccount_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoyaltyAccount" ADD CONSTRAINT "LoyaltyAccount_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "LoyaltyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LoyaltyTxn" ADD CONSTRAINT "LoyaltyTxn_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LoyaltyAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
