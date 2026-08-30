CREATE TABLE IF NOT EXISTS "SalesDailyReport" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "businessDate" DATE NOT NULL,
  "salespersonId" UUID NOT NULL,
  "submittedAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SalesDailyReport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SalesDailyReportItem" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "reportId" UUID NOT NULL,
  "customerId" UUID NOT NULL,
  "customerName" TEXT NOT NULL,
  "wechat" TEXT,
  "acquiredAt" DATE,
  "groupName" TEXT NOT NULL,
  "isThousandCustomer" BOOLEAN NOT NULL DEFAULT false,
  "purchaseAmountCents" BIGINT NOT NULL DEFAULT 0,
  "contacted" BOOLEAN NOT NULL DEFAULT false,
  "deepChatted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SalesDailyReportItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SalesDailyReport_salespersonId_businessDate_key"
  ON "SalesDailyReport"("salespersonId", "businessDate");

CREATE INDEX IF NOT EXISTS "SalesDailyReport_businessDate_idx"
  ON "SalesDailyReport"("businessDate");

CREATE UNIQUE INDEX IF NOT EXISTS "SalesDailyReportItem_reportId_customerId_key"
  ON "SalesDailyReportItem"("reportId", "customerId");

CREATE INDEX IF NOT EXISTS "SalesDailyReportItem_customerId_idx"
  ON "SalesDailyReportItem"("customerId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'SalesDailyReport_salespersonId_fkey'
  ) THEN
    ALTER TABLE "SalesDailyReport"
      ADD CONSTRAINT "SalesDailyReport_salespersonId_fkey"
      FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'SalesDailyReportItem_reportId_fkey'
  ) THEN
    ALTER TABLE "SalesDailyReportItem"
      ADD CONSTRAINT "SalesDailyReportItem_reportId_fkey"
      FOREIGN KEY ("reportId") REFERENCES "SalesDailyReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
