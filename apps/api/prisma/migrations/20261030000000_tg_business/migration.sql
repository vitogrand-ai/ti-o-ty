-- Telegram для бизнеса: диалог помнит id подключения, чтобы отвечать от имени рабочего аккаунта
ALTER TABLE "Conversation" ADD COLUMN "tgBusinessConnId" TEXT;
