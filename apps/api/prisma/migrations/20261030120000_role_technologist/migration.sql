-- Роль «Технолог»: права как у мастеров цеха — только раздел «Цех»
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'TECHNOLOGIST';
