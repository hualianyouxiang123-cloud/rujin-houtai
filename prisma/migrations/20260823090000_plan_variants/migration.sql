ALTER TABLE "DailyPlan"
  ADD COLUMN IF NOT EXISTS "variantKey" TEXT NOT NULL DEFAULT 'A',
  ADD COLUMN IF NOT EXISTS "variantName" TEXT NOT NULL DEFAULT '保守';

ALTER TABLE "Purchase"
  ADD COLUMN IF NOT EXISTS "variantKey" TEXT NOT NULL DEFAULT 'A';

ALTER TABLE "PurchaseAdjustmentRequest"
  ADD COLUMN IF NOT EXISTS "variantKey" TEXT NOT NULL DEFAULT 'A';

DROP INDEX IF EXISTS "DailyPlan_businessDate_sessionKey_key";
DROP INDEX IF EXISTS "DailyPlan_businessDate_sortOrder_idx";
DROP INDEX IF EXISTS "Purchase_customerId_businessDate_sessionKey_key";
DROP INDEX IF EXISTS "Purchase_businessDate_sessionKey_salespersonId_groupId_status_idx";
DROP INDEX IF EXISTS "Purchase_customerId_businessDate_sessionKey_idx";
DROP INDEX IF EXISTS "PurchaseAdjustmentRequest_salespersonId_businessDate_sessionKey_idx";

CREATE UNIQUE INDEX IF NOT EXISTS "DailyPlan_businessDate_sessionKey_variantKey_key"
  ON "DailyPlan"("businessDate", "sessionKey", "variantKey");
CREATE INDEX IF NOT EXISTS "DailyPlan_businessDate_sortOrder_variantKey_idx"
  ON "DailyPlan"("businessDate", "sortOrder", "variantKey");
CREATE INDEX IF NOT EXISTS "DailyPlan_businessDate_sessionKey_sortOrder_idx"
  ON "DailyPlan"("businessDate", "sessionKey", "sortOrder");

CREATE UNIQUE INDEX IF NOT EXISTS "Purchase_customerId_businessDate_sessionKey_variantKey_key"
  ON "Purchase"("customerId", "businessDate", "sessionKey", "variantKey");
CREATE INDEX IF NOT EXISTS "Purchase_businessDate_sessionKey_variantKey_salespersonId_groupId_status_idx"
  ON "Purchase"("businessDate", "sessionKey", "variantKey", "salespersonId", "groupId", "status");
CREATE INDEX IF NOT EXISTS "Purchase_customerId_businessDate_sessionKey_variantKey_idx"
  ON "Purchase"("customerId", "businessDate", "sessionKey", "variantKey");

CREATE INDEX IF NOT EXISTS "PurchaseAdjustmentRequest_salespersonId_businessDate_sessionKey_variantKey_idx"
  ON "PurchaseAdjustmentRequest"("salespersonId", "businessDate", "sessionKey", "variantKey");
