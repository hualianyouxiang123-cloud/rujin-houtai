ALTER TABLE "Customer"
  ADD COLUMN "note" TEXT,
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "archivedReason" TEXT;

CREATE TABLE "CompanyRevenueReset" (
  "id" UUID NOT NULL,
  "resetById" UUID NOT NULL,
  "resetDate" DATE NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompanyRevenueReset_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CompanyRevenueReset_resetDate_idx" ON "CompanyRevenueReset"("resetDate");
CREATE INDEX "CompanyRevenueReset_resetById_createdAt_idx" ON "CompanyRevenueReset"("resetById", "createdAt");

ALTER TABLE "CompanyRevenueReset"
  ADD CONSTRAINT "CompanyRevenueReset_resetById_fkey"
  FOREIGN KEY ("resetById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
