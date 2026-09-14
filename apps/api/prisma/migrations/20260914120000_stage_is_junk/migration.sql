-- Нецелевой этап воронки: его сделки не попадают в «Сумму заявок» на дашборде.
ALTER TABLE "Stage" ADD COLUMN "isJunk" BOOLEAN NOT NULL DEFAULT false;

-- Существующие воронки: помечаем «Неквал» — этап нецелевых обращений.
UPDATE "Stage" SET "isJunk" = true WHERE "name" ILIKE 'Неквал%';
