-- Воронка сводится к пяти рабочим этапам (эскиз заказчика): «Ждун»
-- и «Неквалифицирован» — не этапы, а причины отказа. Сделки из них
-- возвращаются в «Оценка работ», сами этапы удаляются.
-- Заодно этапам выставляются контрастные цвета — колонки канбана и полосы
-- планировщика должны различаться с одного взгляда.

-- 1) Сделки из удаляемых этапов → «Оценка работ» той же воронки
UPDATE "Deal" d
SET "stageId" = target."id"
FROM "Stage" s
JOIN "Stage" target
  ON target."pipelineId" = s."pipelineId"
 AND target."name" = 'Оценка работ'
WHERE d."stageId" = s."id"
  AND s."name" IN ('Ждун', 'Ждуны', 'Неквалифицирован');

-- 2) Удаляем сами этапы (сделок в них уже нет)
DELETE FROM "Stage"
WHERE "name" IN ('Ждун', 'Ждуны', 'Неквалифицирован')
  AND "kind" = 'OPEN';

-- 3) Контрастная палитра рабочих этапов
UPDATE "Stage" SET "color" = '#2E90FA' WHERE "name" = 'Новый заказ';
UPDATE "Stage" SET "color" = '#7C5CFC' WHERE "name" = 'Оценка работ';
UPDATE "Stage" SET "color" = '#F79009' WHERE "name" = 'Приёмка изделия';
UPDATE "Stage" SET "color" = '#E8467C' WHERE "name" = 'Цех';
UPDATE "Stage" SET "color" = '#06A5A5' WHERE "name" = 'Выдача заказа';
UPDATE "Stage" SET "color" = '#12B76A' WHERE "kind" = 'WON';
UPDATE "Stage" SET "color" = '#F04438' WHERE "kind" = 'LOST';
