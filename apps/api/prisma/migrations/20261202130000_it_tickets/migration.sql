CREATE TABLE "ItTicket" (
  "id" TEXT NOT NULL,
  "number" SERIAL NOT NULL,
  "authorId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "expectedResult" TEXT NOT NULL DEFAULT '',
  "priority" TEXT NOT NULL DEFAULT 'NORMAL',
  "pagePath" TEXT,
  "status" TEXT NOT NULL DEFAULT 'NEW',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "resolution" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ItTicket_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ItAttachment" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "data" BYTEA NOT NULL,
  CONSTRAINT "ItAttachment_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ItComment" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "authorName" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ItComment_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ItRun" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "approvedBy" TEXT NOT NULL,
  "task" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "baseCommit" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "executionId" TEXT,
  "summary" TEXT,
  "patch" TEXT,
  "checks" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "ItRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ItTicket_number_key" ON "ItTicket"("number");
CREATE INDEX "ItTicket_authorId_createdAt_idx" ON "ItTicket"("authorId", "createdAt");
CREATE INDEX "ItTicket_status_createdAt_idx" ON "ItTicket"("status", "createdAt");
CREATE INDEX "ItAttachment_ticketId_idx" ON "ItAttachment"("ticketId");
CREATE INDEX "ItComment_ticketId_createdAt_idx" ON "ItComment"("ticketId", "createdAt");
CREATE INDEX "ItRun_status_createdAt_idx" ON "ItRun"("status", "createdAt");
CREATE INDEX "ItRun_ticketId_createdAt_idx" ON "ItRun"("ticketId", "createdAt");
ALTER TABLE "ItTicket" ADD CONSTRAINT "ItTicket_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ItAttachment" ADD CONSTRAINT "ItAttachment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "ItTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ItComment" ADD CONSTRAINT "ItComment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "ItTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ItRun" ADD CONSTRAINT "ItRun_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "ItTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Даже конкурентные запросы не могут создать два активных запуска одной заявки.
CREATE UNIQUE INDEX "ItRun_one_active_per_ticket" ON "ItRun"("ticketId") WHERE "status" IN ('QUEUED', 'RUNNING');

ALTER TABLE "ItRun"
  ADD COLUMN "reviewStatus" TEXT,
  ADD COLUMN "reviewedBy" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "prExecutionId" TEXT,
  ADD COLUMN "pullRequestUrl" TEXT;

-- Модель ИИ, выбранная администратором перед запуском IT-заявки
ALTER TABLE "ItRun" ADD COLUMN "model" TEXT;
