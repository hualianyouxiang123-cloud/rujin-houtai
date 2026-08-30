ALTER TABLE "Customer"
  ADD COLUMN IF NOT EXISTS "wechatQrUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "alipayQrUrl" TEXT;

DROP INDEX IF EXISTS "Customer_phoneHash_key";
DROP INDEX IF EXISTS "Customer_wechatHash_key";
DROP INDEX IF EXISTS "SalesGroup_salespersonId_name_key";

CREATE INDEX IF NOT EXISTS "Customer_phoneHash_idx" ON "Customer"("phoneHash");
CREATE INDEX IF NOT EXISTS "Customer_wechatHash_idx" ON "Customer"("wechatHash");
CREATE INDEX IF NOT EXISTS "SalesGroup_salespersonId_name_status_idx" ON "SalesGroup"("salespersonId", "name", "status");
