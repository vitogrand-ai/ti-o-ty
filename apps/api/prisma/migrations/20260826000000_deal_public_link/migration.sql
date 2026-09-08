-- Публичная страница заказа: клиент смотрит статус, готовность и остаток
-- к оплате по неугадываемой ссылке, без входа в CRM.
--
-- Токен nullable: у существующих заказов ссылки нет — она выдаётся менеджером
-- по кнопке и так же отзывается (publicToken → NULL). Уникальный индекс делает
-- токен адресом страницы; NULL-ы в Postgres друг с другом не конфликтуют,
-- поэтому заказов без ссылки может быть сколько угодно.
ALTER TABLE "Deal"
  ADD COLUMN "publicToken"     TEXT,
  ADD COLUMN "publicViewCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "publicViewedAt"  TIMESTAMP(3);

CREATE UNIQUE INDEX "Deal_publicToken_key" ON "Deal"("publicToken");
