-- Поля заказа химчистки в сделке (карточка как в Битрикс24 заказчика):
-- изделие, доставка/выдача, оплата, готовность, отзыв и блок подрядчика.
ALTER TABLE "Deal"
  ADD COLUMN "itemName" TEXT,
  ADD COLUMN "itemCategory" TEXT,
  ADD COLUMN "workCategory" TEXT,
  ADD COLUMN "deliveryType" TEXT,
  ADD COLUMN "deliveryAt" TIMESTAMP(3),
  ADD COLUMN "paymentType" TEXT,
  ADD COLUMN "readyAt" TIMESTAMP(3),
  ADD COLUMN "issueType" TEXT,
  ADD COLUMN "askReview" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "contractorName" TEXT,
  ADD COLUMN "contractorOrderNo" TEXT,
  ADD COLUMN "masterName" TEXT,
  ADD COLUMN "contractorSum" DECIMAL(12,2);
