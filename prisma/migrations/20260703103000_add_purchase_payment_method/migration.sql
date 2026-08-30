DO $$
BEGIN
  CREATE TYPE "RegularPaymentMethod" AS ENUM ('WECHAT_TRANSFER', 'DISTRIBUTION_CODE', 'ALIPAY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Purchase" ADD COLUMN IF NOT EXISTS "regularPaymentMethod" "RegularPaymentMethod";
ALTER TABLE "PurchaseAdjustmentRequest" ADD COLUMN IF NOT EXISTS "regularPaymentMethod" "RegularPaymentMethod";
