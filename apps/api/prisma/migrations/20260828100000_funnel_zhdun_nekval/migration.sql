-- Возвращаем «Ждун» и «Неквал» рабочими этапами воронки: заказчик хочет
-- видеть их колонками (эскиз data/доработка 1/CRM и воронка.jpg), а не только
-- причинами отказа. Миграция 20260821170000_funnel_five_stages их убирала.
-- Ставим после «Выдачи заказа»: сортировка UI всё равно держит OPEN перед
-- финальными «Успех»/«Отказ».
INSERT INTO "Stage" ("id", "pipelineId", "name", "kind", "color", "position", "createdAt")
SELECT gen_random_uuid()::text, p."id", v."name", 'OPEN', v."color", v."position", NOW()
FROM "Pipeline" p
CROSS JOIN (VALUES
  ('Ждун', '#98A2B3', 5),
  ('Неквал', '#667085', 6)
) AS v("name", "color", "position")
WHERE NOT EXISTS (
  SELECT 1 FROM "Stage" s WHERE s."pipelineId" = p."id" AND s."name" = v."name"
);
