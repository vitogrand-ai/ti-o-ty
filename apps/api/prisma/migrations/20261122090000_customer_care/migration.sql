ALTER TABLE "Task" ADD COLUMN "careKey" TEXT, ADD COLUMN "conversationId" TEXT;
CREATE UNIQUE INDEX "Task_careKey_key" ON "Task"("careKey");
ALTER TABLE "Task" ADD CONSTRAINT "Task_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Deal" ADD COLUMN "stageEnteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "DealAttachment" ADD COLUMN "publicVisible" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "CareJob" (
 "id" TEXT NOT NULL, "key" TEXT NOT NULL, "event" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'PENDING', "dueAt" TIMESTAMP(3) NOT NULL,
 "dealId" TEXT, "clientId" TEXT, "conversationId" TEXT, "payload" JSONB,
 "text" TEXT, "error" TEXT, "startedAt" TIMESTAMP(3), "sentAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "CareJob_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CareJob_key_key" ON "CareJob"("key");
CREATE INDEX "CareJob_status_dueAt_idx" ON "CareJob"("status", "dueAt");
CREATE INDEX "CareJob_dealId_idx" ON "CareJob"("dealId");
CREATE TABLE "CareSurvey" (
 "id" TEXT NOT NULL, "dealId" TEXT NOT NULL, "token" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL, "recommendation" INTEGER, "result" INTEGER,
 "factor" TEXT, "comment" TEXT, "answeredAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "CareSurvey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CareSurvey_dealId_key" ON "CareSurvey"("dealId");
CREATE UNIQUE INDEX "CareSurvey_token_key" ON "CareSurvey"("token");
ALTER TABLE "Message" ADD COLUMN "deliveryState" TEXT;
ALTER TABLE "Client" ADD COLUMN "careOptOut" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Conversation" ADD COLUMN "careOptOut" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Deal" ADD COLUMN "careAcceptedAt" TIMESTAMP(3);
