CREATE TABLE IF NOT EXISTS "SalesPerformanceAdjustment" (
  "id" UUID NOT NULL,
  "salespersonId" UUID NOT NULL,
  "businessDate" DATE NOT NULL,
  "amountCents" BIGINT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesPerformanceAdjustment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SalesPerformanceAdjustment_dedupeKey_key"
  ON "SalesPerformanceAdjustment"("dedupeKey");

CREATE INDEX IF NOT EXISTS "SalesPerformanceAdjustment_salespersonId_businessDate_idx"
  ON "SalesPerformanceAdjustment"("salespersonId", "businessDate");

CREATE INDEX IF NOT EXISTS "SalesPerformanceAdjustment_businessDate_idx"
  ON "SalesPerformanceAdjustment"("businessDate");

ALTER TABLE "SalesPerformanceAdjustment"
  ADD CONSTRAINT "SalesPerformanceAdjustment_salespersonId_fkey"
  FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
