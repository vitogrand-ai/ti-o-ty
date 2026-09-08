-- Программа лояльности сводится к двум уровням (решение владельца):
-- 5% всем, 7% тем, кто оплатил больше 50 000 ₽ за всё время.
-- Средний уровень «Серебро» убран.

-- 1) Настройки: ставки 5/7, единственный порог 50 000, ключи SILVER удалены
UPDATE "Setting"
SET value = jsonb_set(
      jsonb_set(
        (value::jsonb #- '{rates,SILVER}') #- '{thresholds,SILVER}',
        '{rates}',
        jsonb_build_object('START', 5, 'TITAN', 7)
      ),
      '{thresholds}',
      jsonb_build_object('TITAN', 50000)
    )
WHERE key = 'loyalty';

-- 2) Счета клиентов пересчитываем по новому порогу: «Серебро» больше нет
UPDATE "LoyaltyAccount"
SET "level" = CASE WHEN "lifetimeSpend" >= 50000 THEN 'TITAN' ELSE 'START' END
WHERE "level" NOT IN ('START', 'TITAN')
   OR ("level" = 'TITAN' AND "lifetimeSpend" < 50000)
   OR ("level" = 'START' AND "lifetimeSpend" >= 50000);
