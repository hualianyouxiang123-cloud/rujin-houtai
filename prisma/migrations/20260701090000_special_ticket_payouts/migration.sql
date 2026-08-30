ALTER TABLE "Purchase"
  ADD COLUMN IF NOT EXISTS "specialTicketAmountCents" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "PurchaseAdjustmentRequest"
  ADD COLUMN IF NOT EXISTS "specialTicketAmountCents" BIGINT;

CREATE TABLE IF NOT EXISTS "SpecialTicketPayoutResolution" (
  "id" UUID NOT NULL,
  "purchaseId" UUID NOT NULL,
  "handledAmountCents" BIGINT NOT NULL,
  "handledById" UUID NOT NULL,
  "handledByName" TEXT NOT NULL,
  "handledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SpecialTicketPayoutResolution_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SpecialTicketPayoutResolution_purchaseId_key"
  ON "SpecialTicketPayoutResolution"("purchaseId");

CREATE INDEX IF NOT EXISTS "SpecialTicketPayoutResolution_handledById_handledAt_idx"
  ON "SpecialTicketPayoutResolution"("handledById", "handledAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'SpecialTicketPayoutResolution_purchaseId_fkey'
  ) THEN
    ALTER TABLE "SpecialTicketPayoutResolution"
      ADD CONSTRAINT "SpecialTicketPayoutResolution_purchaseId_fkey"
      FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'SpecialTicketPayoutResolution_handledById_fkey'
  ) THEN
    ALTER TABLE "SpecialTicketPayoutResolution"
      ADD CONSTRAINT "SpecialTicketPayoutResolution_handledById_fkey"
      FOREIGN KEY ("handledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
