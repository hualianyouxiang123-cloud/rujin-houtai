ALTER TABLE "DailyPlan" ADD COLUMN IF NOT EXISTS "sessionKey" TEXT NOT NULL DEFAULT 'default';
ALTER TABLE "DailyPlan" ADD COLUMN IF NOT EXISTS "sessionName" TEXT NOT NULL DEFAULT '默认场次';
ALTER TABLE "DailyPlan" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Purchase" ADD COLUMN IF NOT EXISTS "sessionKey" TEXT NOT NULL DEFAULT 'default';
ALTER TABLE "PurchaseAdjustmentRequest" ADD COLUMN IF NOT EXISTS "sessionKey" TEXT NOT NULL DEFAULT 'default';

DROP INDEX IF EXISTS "DailyPlan_businessDate_key";
DROP INDEX IF EXISTS "Purchase_customerId_businessDate_key";
DROP INDEX IF EXISTS "Purchase_businessDate_salespersonId_groupId_status_idx";
DROP INDEX IF EXISTS "Purchase_customerId_businessDate_idx";
DROP INDEX IF EXISTS "PurchaseAdjustmentRequest_salespersonId_businessDate_idx";

CREATE UNIQUE INDEX IF NOT EXISTS "DailyPlan_businessDate_sessionKey_key" ON "DailyPlan"("businessDate", "sessionKey");
CREATE INDEX IF NOT EXISTS "DailyPlan_businessDate_sortOrder_idx" ON "DailyPlan"("businessDate", "sortOrder");

CREATE UNIQUE INDEX IF NOT EXISTS "Purchase_customerId_businessDate_sessionKey_key" ON "Purchase"("customerId", "businessDate", "sessionKey");
CREATE INDEX IF NOT EXISTS "Purchase_businessDate_sessionKey_salespersonId_groupId_status_idx" ON "Purchase"("businessDate", "sessionKey", "salespersonId", "groupId", "status");
CREATE INDEX IF NOT EXISTS "Purchase_customerId_businessDate_sessionKey_idx" ON "Purchase"("customerId", "businessDate", "sessionKey");

CREATE INDEX IF NOT EXISTS "PurchaseAdjustmentRequest_salespersonId_businessDate_sessionKey_idx" ON "PurchaseAdjustmentRequest"("salespersonId", "businessDate", "sessionKey");
