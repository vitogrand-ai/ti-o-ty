-- Доработка «Диалогов» до функционала VIVA RENT:
--  - новые каналы Авито и MAX;
--  - учёт лида прямо на диалоге (стадия, сумма заявки, причина отказа);
--  - отсрочка «клиент просил вернуться позже» (snooze);
--  - индекс по id сообщения канала — для опроса Авито.

-- Новые каналы. BEFORE/AFTER выравнивает порядок значений со schema.prisma,
-- иначе CI-проверка дрейфа схема ⇔ миграции увидит расхождение.
ALTER TYPE "ChannelType" ADD VALUE 'AVITO' AFTER 'WHATSAPP';
ALTER TYPE "ChannelType" ADD VALUE 'MAX' AFTER 'VK';

-- Стадия обработки лида
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'WON', 'LOST');

ALTER TABLE "Conversation" ADD COLUMN "leadStatus" "LeadStatus" NOT NULL DEFAULT 'NEW';
ALTER TABLE "Conversation" ADD COLUMN "expectedAmount" DECIMAL(12,2);
ALTER TABLE "Conversation" ADD COLUMN "lostReason" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "snoozeUntil" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "snoozeNote" TEXT;

CREATE INDEX "Conversation_leadStatus_idx" ON "Conversation"("leadStatus");
CREATE INDEX "Conversation_snoozeUntil_idx" ON "Conversation"("snoozeUntil");

CREATE INDEX "Message_externalId_idx" ON "Message"("externalId");
