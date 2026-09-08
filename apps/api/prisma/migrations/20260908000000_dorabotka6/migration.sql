-- Доработка 6: роли мастеров цеха, «Светофор», выручка с этапа приёмки,
-- вложения сообщений и единая ставка кэшбэка 7%.

-- 1) Роли мастеров: доступ только к разделу «Цех»
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MASTER_CLEAN';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MASTER_PAINT';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MASTER_REPAIR';

-- 2) Этап: с какого шага воронки заказ считается выручкой и где он «в цехе»
ALTER TABLE "Stage"
  ADD COLUMN IF NOT EXISTS "revenueStart" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "isWorkshop"   BOOLEAN NOT NULL DEFAULT false;

UPDATE "Stage" SET "revenueStart" = true WHERE "name" ILIKE 'Приёмка%' OR "name" ILIKE 'Приемка%';
UPDATE "Stage" SET "isWorkshop"   = true WHERE "name" ILIKE 'Цех%';

-- 3) Сделка: момент приёмки (база выручки) и состояние «Светофора»
ALTER TABLE "Deal"
  ADD COLUMN IF NOT EXISTS "acceptedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "workshopState" JSONB;

CREATE INDEX IF NOT EXISTS "Deal_acceptedAt_idx" ON "Deal"("acceptedAt");

-- Историю переходов мы не храним, поэтому старым заказам, которые уже дошли
-- до приёмки или дальше, ставим момент приёмки задним числом: дата закрытия,
-- иначе последнее изменение карточки.
UPDATE "Deal" d
SET "acceptedAt" = COALESCE(d."closedAt", d."updatedAt")
FROM "Stage" s, "Stage" acc
WHERE d."stageId" = s."id"
  AND acc."pipelineId" = s."pipelineId"
  AND acc."revenueStart" = true
  AND d."acceptedAt" IS NULL
  AND (s."kind" = 'WON' OR (s."kind" = 'OPEN' AND s."position" >= acc."position"));

-- 4) Вложения сообщений «Диалогов» (фото из ВК и других каналов)
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "attachments" JSONB;

-- 5) Программа лояльности: единая ставка 7% и приветственные баллы на полгода
UPDATE "Setting"
SET value = (value::jsonb || jsonb_build_object('cashbackPct', 7, 'welcomeTtlDays', 180))
WHERE key = 'loyalty';
