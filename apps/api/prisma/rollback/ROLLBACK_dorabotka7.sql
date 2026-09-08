-- ОТКАТ доработки 7. Зеркало миграции 20260908120000_dorabotka7.
--
-- Когда нужен: доработку не согласовали и её решили убрать из базы совсем.
-- Если достаточно «выключить» — не запускайте это: модули и так выключены
-- флагами в Setting['features'], а таблицы пустые и никому не мешают.
--
-- ЧТО УДАЛЯЕТСЯ БЕЗВОЗВРАТНО: филиалы, журнал автоуведомлений, фискальные
-- чеки, изделия со штрих-кодами, склад с движениями, начисления зарплаты,
-- курьерские рейсы, жалобы. Сделайте дамп базы перед запуском:
--   pg_dump "$DATABASE_URL" -Fc -f before-rollback7.dump
--
-- Данные CRM (сделки, клиенты, оплаты, лояльность) НЕ затрагиваются:
-- снимаются только добавленные необязательные колонки.
--
-- Запуск:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f ROLLBACK_dorabotka7.sql
-- После:   удалить строку миграции из журнала Prisma (последняя команда ниже)
--          и вернуть код в состояние ветки main.

BEGIN;

-- ─── Таблицы (в порядке зависимостей) ───
DROP TABLE IF EXISTS "Complaint"     CASCADE;
DROP TABLE IF EXISTS "Delivery"      CASCADE;
DROP TABLE IF EXISTS "PayrollEntry"  CASCADE;
DROP TABLE IF EXISTS "PayrollRule"   CASCADE;
DROP TABLE IF EXISTS "MaterialNorm"  CASCADE;
DROP TABLE IF EXISTS "StockMove"     CASCADE;
DROP TABLE IF EXISTS "Material"      CASCADE;
DROP TABLE IF EXISTS "DealUnit"      CASCADE;
DROP TABLE IF EXISTS "FiscalReceipt" CASCADE;
DROP TABLE IF EXISTS "NotifyLog"     CASCADE;

-- ─── Необязательные колонки, добавленные к существующим таблицам ───
ALTER TABLE "Deal"    DROP COLUMN IF EXISTS "masterId";
ALTER TABLE "Deal"    DROP COLUMN IF EXISTS "branchId";
ALTER TABLE "User"    DROP COLUMN IF EXISTS "branchId";
ALTER TABLE "Expense" DROP COLUMN IF EXISTS "branchId";

DROP TABLE IF EXISTS "Branch" CASCADE;

-- ─── Типы ───
DROP TYPE IF EXISTS "ComplaintStatus";
DROP TYPE IF EXISTS "ComplaintSeverity";
DROP TYPE IF EXISTS "DeliveryStatus";
DROP TYPE IF EXISTS "DeliveryKind";
DROP TYPE IF EXISTS "PayrollStatus";
DROP TYPE IF EXISTS "PayrollKind";
DROP TYPE IF EXISTS "StockMoveType";
DROP TYPE IF EXISTS "FiscalStatus";
DROP TYPE IF EXISTS "FiscalKind";
DROP TYPE IF EXISTS "NotifyStatus";

-- ─── Флаги модулей ───
DELETE FROM "Setting" WHERE key IN ('features', 'notify', 'fiscal');

-- ─── Журнал миграций Prisma ───
-- Без этой строки `prisma migrate deploy` посчитает миграцию применённой
-- и не накатит её заново.
DELETE FROM "_prisma_migrations" WHERE migration_name = '20260908120000_dorabotka7';

COMMIT;

-- ПРИМЕЧАНИЕ. Значение 'COURIER' в типе "Role" не удаляется: PostgreSQL не
-- умеет убирать значение из enum, а пересоздание типа переписало бы всю
-- таблицу пользователей. Лишнее значение в справочнике безвредно — роль
-- никому не назначена. Если она всё же где-то стоит, сначала:
--   UPDATE "User" SET role = 'EMPLOYEE' WHERE role = 'COURIER';
