CREATE TABLE "RiskAlertResolution" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "alertKey" TEXT NOT NULL,
  "settlementDate" DATE NOT NULL,
  "scope" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "salespersonId" UUID NOT NULL,
  "groupId" UUID,
  "customerId" UUID,
  "reason" TEXT NOT NULL,
  "handledById" UUID NOT NULL,
  "handledByName" TEXT NOT NULL,
  "handledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RiskAlertResolution_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RiskAlertResolution_alertKey_key" ON "RiskAlertResolution"("alertKey");
CREATE INDEX "RiskAlertResolution_settlementDate_idx" ON "RiskAlertResolution"("settlementDate");
CREATE INDEX "RiskAlertResolution_salespersonId_settlementDate_idx" ON "RiskAlertResolution"("salespersonId", "settlementDate");
