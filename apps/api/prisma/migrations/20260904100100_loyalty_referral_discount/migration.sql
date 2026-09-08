-- Реферальная программа по правкам владельца (доработка 5, п. 8):
-- пригласившему — бонусы после первого выданного заказа друга,
-- приглашённому — скидка 10% на первый заказ вместо баллов.

-- 1) Счёт помнит, начислили ли вознаграждение пригласившему и цела ли скидка
ALTER TABLE "LoyaltyAccount"
  ADD COLUMN IF NOT EXISTS "referralRewardedAt"   TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "inviteDiscountPct"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "inviteDiscountUsedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "inviteDiscountDealId" TEXT;

-- 2) Настройки: приветственные пресеты, бонус за отзыв и процент скидки другу.
--    Ключ referralInvitee (баллы приглашённому) больше не используется.
UPDATE "Setting"
SET value = (
      (value::jsonb - 'referralInvitee')
      || jsonb_build_object(
           'welcomePresets', jsonb_build_array(200, 300, 500, 1000),
           'reviewBonus', 300,
           'referralInviteeDiscountPct', 10
         )
    )
WHERE key = 'loyalty';
