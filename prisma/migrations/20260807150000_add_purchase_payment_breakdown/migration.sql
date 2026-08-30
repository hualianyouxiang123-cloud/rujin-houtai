ALTER TABLE "Purchase"
  ADD COLUMN IF NOT EXISTS "regularWechatAmountCents" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "regularDistributionAmountCents" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "regularAlipayAmountCents" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "PurchaseAdjustmentRequest"
  ADD COLUMN IF NOT EXISTS "regularWechatAmountCents" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "regularDistributionAmountCents" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "regularAlipayAmountCents" BIGINT NOT NULL DEFAULT 0;

UPDATE "Purchase"
SET
  "regularWechatAmountCents" = CASE WHEN "regularPaymentMethod" = 'WECHAT_TRANSFER' THEN GREATEST("amountCents" - "specialTicketAmountCents", 0) ELSE 0 END,
  "regularDistributionAmountCents" = CASE WHEN "regularPaymentMethod" = 'DISTRIBUTION_CODE' THEN GREATEST("amountCents" - "specialTicketAmountCents", 0) ELSE 0 END,
  "regularAlipayAmountCents" = CASE WHEN "regularPaymentMethod" = 'ALIPAY' THEN GREATEST("amountCents" - "specialTicketAmountCents", 0) ELSE 0 END
WHERE "regularWechatAmountCents" = 0
  AND "regularDistributionAmountCents" = 0
  AND "regularAlipayAmountCents" = 0;

UPDATE "PurchaseAdjustmentRequest"
SET
  "regularWechatAmountCents" = CASE WHEN "regularPaymentMethod" = 'WECHAT_TRANSFER' THEN GREATEST(COALESCE("amountCents", 0) - COALESCE("specialTicketAmountCents", 0), 0) ELSE 0 END,
  "regularDistributionAmountCents" = CASE WHEN "regularPaymentMethod" = 'DISTRIBUTION_CODE' THEN GREATEST(COALESCE("amountCents", 0) - COALESCE("specialTicketAmountCents", 0), 0) ELSE 0 END,
  "regularAlipayAmountCents" = CASE WHEN "regularPaymentMethod" = 'ALIPAY' THEN GREATEST(COALESCE("amountCents", 0) - COALESCE("specialTicketAmountCents", 0), 0) ELSE 0 END
WHERE "regularWechatAmountCents" = 0
  AND "regularDistributionAmountCents" = 0
  AND "regularAlipayAmountCents" = 0;

ALTER TABLE "Purchase"
  ADD CONSTRAINT "Purchase_regular_payment_amounts_nonnegative"
  CHECK (
    "regularWechatAmountCents" >= 0
    AND "regularDistributionAmountCents" >= 0
    AND "regularAlipayAmountCents" >= 0
  );

ALTER TABLE "PurchaseAdjustmentRequest"
  ADD CONSTRAINT "PurchaseAdjustmentRequest_regular_payment_amounts_nonnegative"
  CHECK (
    "regularWechatAmountCents" >= 0
    AND "regularDistributionAmountCents" >= 0
    AND "regularAlipayAmountCents" >= 0
  );
