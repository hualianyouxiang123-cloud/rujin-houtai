CREATE TYPE "AdjustmentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "AdjustmentAction" AS ENUM ('CREATE', 'UPDATE', 'VOID');

ALTER TABLE "DailyClose"
  ADD COLUMN "changedAfterConfirmation" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reopenedAt" TIMESTAMP(3);

CREATE TABLE "PurchaseAdjustmentRequest" (
  "id" UUID NOT NULL,
  "clientId" TEXT,
  "purchaseId" UUID,
  "salespersonId" UUID NOT NULL,
  "reviewerId" UUID,
  "customerId" UUID NOT NULL,
  "groupId" UUID NOT NULL,
  "businessDate" DATE NOT NULL,
  "action" "AdjustmentAction" NOT NULL,
  "amountCents" BIGINT,
  "note" TEXT,
  "before" JSONB,
  "after" JSONB NOT NULL,
  "status" "AdjustmentStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PurchaseAdjustmentRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SalesCommissionReset" (
  "id" UUID NOT NULL,
  "salespersonId" UUID NOT NULL,
  "resetById" UUID NOT NULL,
  "resetDate" DATE NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesCommissionReset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PurchaseAdjustmentRequest_clientId_key" ON "PurchaseAdjustmentRequest"("clientId");
CREATE INDEX "PurchaseAdjustmentRequest_status_createdAt_idx" ON "PurchaseAdjustmentRequest"("status", "createdAt");
CREATE INDEX "PurchaseAdjustmentRequest_salespersonId_businessDate_idx" ON "PurchaseAdjustmentRequest"("salespersonId", "businessDate");
CREATE INDEX "PurchaseAdjustmentRequest_purchaseId_idx" ON "PurchaseAdjustmentRequest"("purchaseId");
CREATE INDEX "SalesCommissionReset_salespersonId_resetDate_idx" ON "SalesCommissionReset"("salespersonId", "resetDate");
CREATE INDEX "SalesCommissionReset_resetById_createdAt_idx" ON "SalesCommissionReset"("resetById", "createdAt");

ALTER TABLE "PurchaseAdjustmentRequest" ADD CONSTRAINT "PurchaseAdjustmentRequest_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseAdjustmentRequest" ADD CONSTRAINT "PurchaseAdjustmentRequest_salespersonId_fkey" FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseAdjustmentRequest" ADD CONSTRAINT "PurchaseAdjustmentRequest_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseAdjustmentRequest" ADD CONSTRAINT "PurchaseAdjustmentRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseAdjustmentRequest" ADD CONSTRAINT "PurchaseAdjustmentRequest_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "SalesGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesCommissionReset" ADD CONSTRAINT "SalesCommissionReset_salespersonId_fkey" FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesCommissionReset" ADD CONSTRAINT "SalesCommissionReset_resetById_fkey" FOREIGN KEY ("resetById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
