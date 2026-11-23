ALTER TYPE "PaymentMethod" ADD VALUE 'QR';
ALTER TABLE "Client" ADD COLUMN "vipOverride" BOOLEAN, ADD COLUMN "phoneAliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "mergedIntoId" TEXT;
ALTER TABLE "LoyaltyAccount" ADD COLUMN "referralAliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Deal" ADD COLUMN "assessmentAt" TIMESTAMP(3);
CREATE TABLE "WorkshopAllocation" (
 "id" TEXT PRIMARY KEY, "dealId" TEXT NOT NULL REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "partnerId" TEXT REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 "workshopName" TEXT NOT NULL, "amount" DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK ("amount" >= 0),
 "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finishedAt" TIMESTAMP(3), "note" TEXT
);
CREATE INDEX "WorkshopAllocation_dealId_receivedAt_idx" ON "WorkshopAllocation"("dealId","receivedAt");
CREATE INDEX "WorkshopAllocation_partnerId_receivedAt_idx" ON "WorkshopAllocation"("partnerId","receivedAt");
CREATE TABLE "UserShift" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "startsAt" TIMESTAMP(3) NOT NULL,"endsAt" TIMESTAMP(3) NOT NULL,"note" TEXT, CHECK ("endsAt" > "startsAt")
);
CREATE INDEX "UserShift_userId_startsAt_idx" ON "UserShift"("userId","startsAt");
CREATE TABLE "StaffNotification" (
 "id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "kind" TEXT NOT NULL,"title" TEXT NOT NULL,"text" TEXT NOT NULL,"dealId" TEXT,"key" TEXT NOT NULL UNIQUE,
 "readAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "StaffNotification_userId_readAt_createdAt_idx" ON "StaffNotification"("userId","readAt","createdAt");

ALTER TABLE "StaffFeedback" ADD COLUMN "authorId" TEXT, ADD COLUMN "authorName" TEXT;

ALTER TABLE "Client" ADD CONSTRAINT "Client_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Delivery" ADD COLUMN "autoKey" TEXT;
CREATE UNIQUE INDEX "Delivery_autoKey_key" ON "Delivery"("autoKey");
