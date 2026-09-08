-- Дата привоза: когда курьер забирает изделие у клиента (для типа «Курьер»)
ALTER TABLE "Deal" ADD COLUMN "pickupAt" TIMESTAMP(3);
