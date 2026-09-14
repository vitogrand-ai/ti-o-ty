-- Instagram как канал «Диалогов»: директ и комментарии под постами приходят
-- через того же агрегатора Wazzup, что и WhatsApp.
-- AFTER выравнивает порядок значений со schema.prisma, иначе CI-проверка
-- дрейфа схема ⇔ миграции увидит расхождение.
ALTER TYPE "ChannelType" ADD VALUE 'INSTAGRAM' AFTER 'WHATSAPP';
