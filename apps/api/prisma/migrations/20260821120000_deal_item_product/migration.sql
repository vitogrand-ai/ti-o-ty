-- Изделие переезжает на уровень позиции заказа: в одной сдаче бывает
-- несколько разных вещей (кроссовки + сумка), у каждой свой цвет и бренд.
ALTER TABLE "DealItem" ADD COLUMN "itemName" TEXT;
ALTER TABLE "DealItem" ADD COLUMN "itemColor" TEXT;
ALTER TABLE "DealItem" ADD COLUMN "itemBrand" TEXT;

-- Переносим изделие существующих заказов в их первую позицию, чтобы старые
-- сделки открывались в новой форме заполненными.
UPDATE "DealItem" di
SET "itemName"  = d."itemName",
    "itemColor" = d."itemColor",
    "itemBrand" = d."itemBrand"
FROM "Deal" d
WHERE di."dealId" = d."id"
  AND di."id" = (
    SELECT x."id" FROM "DealItem" x WHERE x."dealId" = d."id" ORDER BY x."id" LIMIT 1
  )
  AND (d."itemName" IS NOT NULL OR d."itemColor" IS NOT NULL OR d."itemBrand" IS NOT NULL);
