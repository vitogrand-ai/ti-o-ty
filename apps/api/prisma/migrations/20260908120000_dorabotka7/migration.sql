-- Доработка 7: десять модулей (автоуведомления, SMS, онлайн-касса, штрих-коды,
-- склад, зарплата, курьеры, жалобы, PWA, филиалы + обмен с 1С).
--
-- Миграция аддитивная: только новые таблицы, типы и НЕОБЯЗАТЕЛЬНЫЕ колонки.
-- Ни одна существующая строка не меняется, старый код продолжает работать.
-- Модули включаются флагами в Setting['features'] и по умолчанию выключены.
-- Откат — ../ROLLBACK_dorabotka7.sql.

-- ─────────────────────────── Роль курьера ───────────────────────────
-- Значение добавляется, но никому не назначается: пока модуль выключен,
-- роль просто существует в справочнике.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'COURIER';

-- ─────────────────────────── Новые типы ───────────────────────────
DO $$ BEGIN
  CREATE TYPE "NotifyStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "FiscalKind" AS ENUM ('SELL', 'SELL_REFUND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "FiscalStatus" AS ENUM ('DRAFT', 'PENDING', 'DONE', 'ERROR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "StockMoveType" AS ENUM ('IN', 'OUT', 'ADJUST');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PayrollKind" AS ENUM ('PERCENT_WORK', 'PER_ITEM', 'SALARY', 'BONUS');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PayrollStatus" AS ENUM ('ACCRUED', 'PAID', 'CANCELED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "DeliveryKind" AS ENUM ('PICKUP', 'DELIVERY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "DeliveryStatus" AS ENUM ('NEW', 'ASSIGNED', 'EN_ROUTE', 'DONE', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ComplaintSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ComplaintStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'RESOLVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 10. Филиалы (мультифилиальность) ────────────────────
CREATE TABLE IF NOT EXISTS "Branch" (
  "id"        TEXT NOT NULL,
  "name"      TEXT NOT NULL,
  "code"      TEXT NOT NULL,
  "address"   TEXT,
  "phone"     TEXT,
  "active"    BOOLEAN NOT NULL DEFAULT true,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Branch_name_key" ON "Branch"("name");
CREATE UNIQUE INDEX IF NOT EXISTS "Branch_code_key" ON "Branch"("code");
CREATE INDEX IF NOT EXISTS "Branch_active_idx" ON "Branch"("active");

-- Необязательные привязки к филиалу. NULL = «филиалы не используются».
ALTER TABLE "User"    ADD COLUMN IF NOT EXISTS "branchId" TEXT;
ALTER TABLE "Deal"    ADD COLUMN IF NOT EXISTS "branchId" TEXT;
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "branchId" TEXT;

CREATE INDEX IF NOT EXISTS "User_branchId_idx"    ON "User"("branchId");
CREATE INDEX IF NOT EXISTS "Deal_branchId_idx"    ON "Deal"("branchId");
CREATE INDEX IF NOT EXISTS "Expense_branchId_idx" ON "Expense"("branchId");

DO $$ BEGIN
  ALTER TABLE "User" ADD CONSTRAINT "User_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Deal" ADD CONSTRAINT "Deal_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Expense" ADD CONSTRAINT "Expense_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────── 6. Мастер-исполнитель заказа (для зарплаты) ────────────────
-- Существующее поле masterName (текст) остаётся: оно заполнено историей.
ALTER TABLE "Deal" ADD COLUMN IF NOT EXISTS "masterId" TEXT;
CREATE INDEX IF NOT EXISTS "Deal_masterId_idx" ON "Deal"("masterId");

DO $$ BEGIN
  ALTER TABLE "Deal" ADD CONSTRAINT "Deal_masterId_fkey"
    FOREIGN KEY ("masterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 1. Журнал автоуведомлений ────────────────────
CREATE TABLE IF NOT EXISTS "NotifyLog" (
  "id"        TEXT NOT NULL,
  "dealId"    TEXT,
  "clientId"  TEXT,
  "event"     TEXT NOT NULL,
  "dedupKey"  TEXT NOT NULL DEFAULT '',
  "channel"   "ChannelType",
  "target"    TEXT,
  "text"      TEXT NOT NULL,
  "status"    "NotifyStatus" NOT NULL DEFAULT 'PENDING',
  "error"     TEXT,
  "manual"    BOOLEAN NOT NULL DEFAULT false,
  "sentAt"    TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NotifyLog_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "NotifyLog_dealId_event_dedupKey_key"
  ON "NotifyLog"("dealId", "event", "dedupKey");
CREATE INDEX IF NOT EXISTS "NotifyLog_createdAt_idx" ON "NotifyLog"("createdAt");
CREATE INDEX IF NOT EXISTS "NotifyLog_status_idx"    ON "NotifyLog"("status");
CREATE INDEX IF NOT EXISTS "NotifyLog_clientId_idx"  ON "NotifyLog"("clientId");

DO $$ BEGIN
  ALTER TABLE "NotifyLog" ADD CONSTRAINT "NotifyLog_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "NotifyLog" ADD CONSTRAINT "NotifyLog_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 3. Фискальные чеки (54-ФЗ) ────────────────────
CREATE TABLE IF NOT EXISTS "FiscalReceipt" (
  "id"           TEXT NOT NULL,
  "dealId"       TEXT NOT NULL,
  "paymentId"    TEXT,
  "kind"         "FiscalKind" NOT NULL DEFAULT 'SELL',
  "status"       "FiscalStatus" NOT NULL DEFAULT 'DRAFT',
  "amount"       DECIMAL(12,2) NOT NULL,
  "provider"     TEXT NOT NULL DEFAULT 'dryrun',
  "externalId"   TEXT,
  "fiscalNumber" TEXT,
  "fiscalSign"   TEXT,
  "ofdUrl"       TEXT,
  "contact"      TEXT,
  "payload"      JSONB,
  "response"     JSONB,
  "error"        TEXT,
  "author"       TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FiscalReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "FiscalReceipt_paymentId_key" ON "FiscalReceipt"("paymentId");
CREATE INDEX IF NOT EXISTS "FiscalReceipt_dealId_idx"    ON "FiscalReceipt"("dealId");
CREATE INDEX IF NOT EXISTS "FiscalReceipt_status_idx"    ON "FiscalReceipt"("status");
CREATE INDEX IF NOT EXISTS "FiscalReceipt_createdAt_idx" ON "FiscalReceipt"("createdAt");

DO $$ BEGIN
  ALTER TABLE "FiscalReceipt" ADD CONSTRAINT "FiscalReceipt_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "FiscalReceipt" ADD CONSTRAINT "FiscalReceipt_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────── 4. Изделия заказа со штрих-кодами ────────────────
CREATE TABLE IF NOT EXISTS "DealUnit" (
  "id"        TEXT NOT NULL,
  "dealId"    TEXT NOT NULL,
  "position"  INTEGER NOT NULL DEFAULT 0,
  "label"     TEXT NOT NULL,
  "itemName"  TEXT,
  "itemColor" TEXT,
  "itemBrand" TEXT,
  "barcode"   TEXT NOT NULL,
  "status"    TEXT NOT NULL DEFAULT 'GRAY',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DealUnit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DealUnit_barcode_key"          ON "DealUnit"("barcode");
CREATE UNIQUE INDEX IF NOT EXISTS "DealUnit_dealId_position_key"  ON "DealUnit"("dealId", "position");
CREATE INDEX        IF NOT EXISTS "DealUnit_dealId_idx"           ON "DealUnit"("dealId");

DO $$ BEGIN
  ALTER TABLE "DealUnit" ADD CONSTRAINT "DealUnit_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 5. Склад и расходники ────────────────────
CREATE TABLE IF NOT EXISTS "Material" (
  "id"          TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "sku"         TEXT,
  "unit"        TEXT NOT NULL DEFAULT 'шт',
  "quantity"    DECIMAL(12,3) NOT NULL DEFAULT 0,
  "minQuantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
  "price"       DECIMAL(12,2) NOT NULL DEFAULT 0,
  "note"        TEXT,
  "active"      BOOLEAN NOT NULL DEFAULT true,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Material_sku_key"    ON "Material"("sku");
CREATE INDEX        IF NOT EXISTS "Material_active_idx" ON "Material"("active");

CREATE TABLE IF NOT EXISTS "StockMove" (
  "id"         TEXT NOT NULL,
  "materialId" TEXT NOT NULL,
  "type"       "StockMoveType" NOT NULL,
  "quantity"   DECIMAL(12,3) NOT NULL,
  "price"      DECIMAL(12,2),
  "dealId"     TEXT,
  "note"       TEXT,
  "author"     TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StockMove_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StockMove_materialId_createdAt_idx" ON "StockMove"("materialId", "createdAt");
CREATE INDEX IF NOT EXISTS "StockMove_dealId_idx"               ON "StockMove"("dealId");
CREATE INDEX IF NOT EXISTS "StockMove_createdAt_idx"            ON "StockMove"("createdAt");

DO $$ BEGIN
  ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_materialId_fkey"
    FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "MaterialNorm" (
  "id"         TEXT NOT NULL,
  "productId"  TEXT NOT NULL,
  "materialId" TEXT NOT NULL,
  "quantity"   DECIMAL(12,3) NOT NULL,
  CONSTRAINT "MaterialNorm_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MaterialNorm_productId_materialId_key" ON "MaterialNorm"("productId", "materialId");
CREATE INDEX        IF NOT EXISTS "MaterialNorm_materialId_idx"           ON "MaterialNorm"("materialId");

DO $$ BEGIN
  ALTER TABLE "MaterialNorm" ADD CONSTRAINT "MaterialNorm_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "MaterialNorm" ADD CONSTRAINT "MaterialNorm_materialId_fkey"
    FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 6. Зарплата и мотивация ────────────────────
CREATE TABLE IF NOT EXISTS "PayrollRule" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT,
  "role"      "Role",
  "kind"      "PayrollKind" NOT NULL DEFAULT 'PERCENT_WORK',
  "value"     DECIMAL(12,2) NOT NULL,
  "active"    BOOLEAN NOT NULL DEFAULT true,
  "note"      TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayrollRule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PayrollRule_userId_idx" ON "PayrollRule"("userId");
CREATE INDEX IF NOT EXISTS "PayrollRule_active_idx" ON "PayrollRule"("active");

DO $$ BEGIN
  ALTER TABLE "PayrollRule" ADD CONSTRAINT "PayrollRule_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "PayrollEntry" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "dealId"    TEXT,
  "period"    TEXT NOT NULL,
  "kind"      "PayrollKind" NOT NULL,
  "amount"    DECIMAL(12,2) NOT NULL,
  "status"    "PayrollStatus" NOT NULL DEFAULT 'ACCRUED',
  "base"      DECIMAL(12,2),
  "note"      TEXT,
  "author"    TEXT,
  "paidAt"    TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayrollEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayrollEntry_userId_period_kind_dealId_key"
  ON "PayrollEntry"("userId", "period", "kind", "dealId");
CREATE INDEX IF NOT EXISTS "PayrollEntry_period_userId_idx" ON "PayrollEntry"("period", "userId");
CREATE INDEX IF NOT EXISTS "PayrollEntry_status_idx"        ON "PayrollEntry"("status");
CREATE INDEX IF NOT EXISTS "PayrollEntry_dealId_idx"        ON "PayrollEntry"("dealId");

DO $$ BEGIN
  ALTER TABLE "PayrollEntry" ADD CONSTRAINT "PayrollEntry_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "PayrollEntry" ADD CONSTRAINT "PayrollEntry_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 7. Курьерская логистика ────────────────────
CREATE TABLE IF NOT EXISTS "Delivery" (
  "id"         TEXT NOT NULL,
  "dealId"     TEXT NOT NULL,
  "kind"       "DeliveryKind" NOT NULL,
  "status"     "DeliveryStatus" NOT NULL DEFAULT 'NEW',
  "courierId"  TEXT,
  "address"    TEXT,
  "contact"    TEXT,
  "plannedAt"  TIMESTAMP(3),
  "doneAt"     TIMESTAMP(3),
  "cost"       DECIMAL(12,2),
  "position"   INTEGER NOT NULL DEFAULT 0,
  "note"       TEXT,
  "failReason" TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Delivery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Delivery_plannedAt_position_idx" ON "Delivery"("plannedAt", "position");
CREATE INDEX IF NOT EXISTS "Delivery_courierId_status_idx"   ON "Delivery"("courierId", "status");
CREATE INDEX IF NOT EXISTS "Delivery_status_idx"             ON "Delivery"("status");
CREATE INDEX IF NOT EXISTS "Delivery_dealId_idx"             ON "Delivery"("dealId");

DO $$ BEGIN
  ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_courierId_fkey"
    FOREIGN KEY ("courierId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ──────────────────── 8. Жалобы и претензии ────────────────────
CREATE TABLE IF NOT EXISTS "Complaint" (
  "id"           TEXT NOT NULL,
  "clientId"     TEXT NOT NULL,
  "dealId"       TEXT,
  "reason"       TEXT NOT NULL,
  "text"         TEXT NOT NULL,
  "severity"     "ComplaintSeverity" NOT NULL DEFAULT 'MEDIUM',
  "status"       "ComplaintStatus" NOT NULL DEFAULT 'NEW',
  "resolution"   TEXT,
  "compensation" DECIMAL(12,2),
  "assigneeId"   TEXT,
  "author"       TEXT,
  "resolvedAt"   TIMESTAMP(3),
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Complaint_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Complaint_status_createdAt_idx" ON "Complaint"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "Complaint_createdAt_idx"        ON "Complaint"("createdAt");
CREATE INDEX IF NOT EXISTS "Complaint_clientId_idx"         ON "Complaint"("clientId");
CREATE INDEX IF NOT EXISTS "Complaint_dealId_idx"           ON "Complaint"("dealId");

DO $$ BEGIN
  ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_assigneeId_fkey"
    FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
