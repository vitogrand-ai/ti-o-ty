ALTER TABLE "Deal" ADD COLUMN "deliveryAddress" TEXT;
ALTER TABLE "Deal" ADD COLUMN "paymentQrPayload" TEXT;
ALTER TABLE "DealItem" ADD COLUMN "selfCleaned" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "repaired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "painted" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "LoyaltyTxn_welcome_once" ON "LoyaltyTxn" ("accountId") WHERE "type" = 'WELCOME';

-- Согласованная ставка программы применяется и к ранее сохранённым настройкам.
UPDATE "Setting" SET "value" = "value"::jsonb || '{"cashbackPct":5,"ttlDays":180,"welcomeTtlDays":180,"reviewBonus":300,"referralInviter":1000,"referralInviteeDiscountPct":10,"expiryWarnDays":[30,7]}'::jsonb WHERE "key" = 'loyalty';
INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES ('features', '{"delivery":true}', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE SET "value" = "Setting"."value"::jsonb || '{"delivery":true}'::jsonb;
INSERT INTO "LeadSource" ("id", "name")
SELECT 'rev8-' || md5(desired.name), desired.name
FROM unnest(ARRAY['Instagram','Яндекс карты','2Гис','Вконтакте','Рекомендация','Сайт СЕО','Сайт Директ','Партнеры']) AS desired(name)
WHERE NOT EXISTS (SELECT 1 FROM "LeadSource" s WHERE s."name" = desired.name);

-- Переносим известные названия в конечный справочник, сохраняя историю справочника.
DO $$
DECLARE target_table TEXT;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['Client','Deal','Conversation','Expense']
  LOOP
    EXECUTE format(
      'UPDATE %I t SET "sourceId" = canonical."id" FROM "LeadSource" old, "LeadSource" canonical
       WHERE t."sourceId" = old."id" AND canonical."name" = CASE old."name"
         WHEN ''ВКонтакте'' THEN ''Вконтакте'' WHEN ''Яндекс.Карты'' THEN ''Яндекс карты''
         WHEN ''2ГИС'' THEN ''2Гис'' WHEN ''Партнёры'' THEN ''Партнеры'' ELSE NULL END',
      target_table);
  END LOOP;
END $$;

CREATE TABLE "StaffFeedback" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'QUESTION',
  "implemented" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "StaffFeedback_userId_idx" ON "StaffFeedback"("userId");
CREATE TABLE "PhotoAlbum" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "publicToken" TEXT UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "AlbumPhoto" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "albumId" TEXT NOT NULL REFERENCES "PhotoAlbum"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "pairKey" TEXT,
  "kind" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AlbumPhoto_albumId_idx" ON "AlbumPhoto"("albumId");
