-- Доставка курьером платная: стоимость указывается в заказе и попадает в квитанцию.
ALTER TABLE "Deal" ADD COLUMN "deliveryCost" DECIMAL(12,2);
