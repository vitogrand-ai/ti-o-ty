-- Учёт расходов (помесячно): статья + сумма, необязательная привязка
-- рекламной траты к источнику привлечения — для ROMI/цен привлечения.

CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "sourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Expense_period_idx" ON "Expense"("period");
CREATE INDEX "Expense_sourceId_idx" ON "Expense"("sourceId");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LeadSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
