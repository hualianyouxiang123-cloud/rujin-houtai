ALTER TABLE "DailyClose"
  ADD COLUMN IF NOT EXISTS "regularAmountCents" BIGINT,
  ADD COLUMN IF NOT EXISTS "specialTicketAmountCents" BIGINT,
  ADD COLUMN IF NOT EXISTS "regularWechatAmountCents" BIGINT,
  ADD COLUMN IF NOT EXISTS "regularDistributionAmountCents" BIGINT,
  ADD COLUMN IF NOT EXISTS "regularAlipayAmountCents" BIGINT;

-- Older code reopened a confirmed close after an approved/admin change.
-- Keep those dates protected when switching to manual confirmation.
UPDATE "DailyClose"
SET
  "status" = 'CONFIRMED',
  "confirmedAt" = COALESCE("confirmedAt", "reopenedAt", "updatedAt")
WHERE "changedAfterConfirmation" = TRUE
  AND "status" = 'PENDING';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DailyClose_snapshot_amounts_nonnegative'
  ) THEN
    ALTER TABLE "DailyClose"
      ADD CONSTRAINT "DailyClose_snapshot_amounts_nonnegative"
      CHECK (
        ("regularAmountCents" IS NULL OR "regularAmountCents" >= 0)
        AND ("specialTicketAmountCents" IS NULL OR "specialTicketAmountCents" >= 0)
        AND ("regularWechatAmountCents" IS NULL OR "regularWechatAmountCents" >= 0)
        AND ("regularDistributionAmountCents" IS NULL OR "regularDistributionAmountCents" >= 0)
        AND ("regularAlipayAmountCents" IS NULL OR "regularAlipayAmountCents" >= 0)
      );
  END IF;
END $$;
