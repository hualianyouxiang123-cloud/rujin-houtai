CREATE SCHEMA IF NOT EXISTS "public";
CREATE TYPE "Role" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'SALESPERSON');
CREATE TYPE "EntityStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');
CREATE TYPE "PlanResult" AS ENUM ('PENDING', 'HIT', 'MISS');
CREATE TYPE "PurchaseStatus" AS ENUM ('ACTIVE', 'VOIDED');
CREATE TYPE "CloseStatus" AS ENUM ('PENDING', 'CONFIRMED');
CREATE TYPE "ConflictStatus" AS ENUM ('OPEN', 'RESOLVED_LOCAL', 'RESOLVED_SERVER');

CREATE TABLE "User" (
  "id" UUID NOT NULL, "username" TEXT NOT NULL, "displayName" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL, "role" "Role" NOT NULL, "portalSlug" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true, "sessionVersion" INTEGER NOT NULL DEFAULT 1,
  "totpSecret" TEXT, "totpEnabled" BOOLEAN NOT NULL DEFAULT false, "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SalesGroup" (
  "id" UUID NOT NULL, "name" TEXT NOT NULL, "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
  "salespersonId" UUID NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SalesGroup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Customer" (
  "id" UUID NOT NULL, "name" TEXT NOT NULL, "phoneEncrypted" TEXT, "phoneHash" TEXT,
  "wechatEncrypted" TEXT, "wechatHash" TEXT, "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
  "salespersonId" UUID NOT NULL, "groupId" UUID NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DailyPlan" (
  "id" UUID NOT NULL, "businessDate" DATE NOT NULL, "title" TEXT NOT NULL, "note" TEXT,
  "odds" DECIMAL(10,4) NOT NULL, "result" "PlanResult" NOT NULL DEFAULT 'PENDING',
  "createdById" UUID NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DailyPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Purchase" (
  "id" UUID NOT NULL, "clientId" TEXT NOT NULL, "businessDate" DATE NOT NULL,
  "amountCents" BIGINT NOT NULL, "note" TEXT, "status" "PurchaseStatus" NOT NULL DEFAULT 'ACTIVE',
  "customerId" UUID NOT NULL, "salespersonId" UUID NOT NULL, "groupId" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayoutConfirmation" (
  "id" UUID NOT NULL, "clientId" TEXT NOT NULL, "planId" UUID NOT NULL, "purchaseId" UUID NOT NULL,
  "amountCents" BIGINT NOT NULL, "confirmedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayoutConfirmation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DailyClose" (
  "id" UUID NOT NULL, "businessDate" DATE NOT NULL, "salespersonId" UUID NOT NULL,
  "status" "CloseStatus" NOT NULL DEFAULT 'PENDING', "purchaseCount" INTEGER NOT NULL DEFAULT 0,
  "receivedAmountCents" BIGINT NOT NULL DEFAULT 0, "confirmedAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "DailyClose_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditLog" (
  "id" UUID NOT NULL, "actorId" UUID NOT NULL, "action" TEXT NOT NULL, "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL, "before" JSONB, "after" JSONB, "ipAddress" TEXT, "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SyncReceipt" (
  "id" UUID NOT NULL, "clientOperationId" TEXT NOT NULL, "actorId" UUID NOT NULL,
  "entityType" TEXT NOT NULL, "entityId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "SyncReceipt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SyncConflict" (
  "id" UUID NOT NULL, "clientOperationId" TEXT NOT NULL, "actorId" UUID NOT NULL,
  "entityType" TEXT NOT NULL, "entityId" TEXT NOT NULL, "baseVersion" INTEGER NOT NULL,
  "localPayload" JSONB NOT NULL, "serverPayload" JSONB NOT NULL,
  "status" "ConflictStatus" NOT NULL DEFAULT 'OPEN', "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "SyncConflict_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SystemSetting" (
  "id" TEXT NOT NULL DEFAULT 'default', "riskThreshold" DECIMAL(5,4) NOT NULL DEFAULT 0.2,
  "version" INTEGER NOT NULL DEFAULT 1, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_portalSlug_key" ON "User"("portalSlug");
CREATE INDEX "SalesGroup_salespersonId_status_idx" ON "SalesGroup"("salespersonId", "status");
CREATE UNIQUE INDEX "SalesGroup_salespersonId_name_key" ON "SalesGroup"("salespersonId", "name");
CREATE UNIQUE INDEX "Customer_phoneHash_key" ON "Customer"("phoneHash");
CREATE UNIQUE INDEX "Customer_wechatHash_key" ON "Customer"("wechatHash");
CREATE INDEX "Customer_salespersonId_groupId_status_idx" ON "Customer"("salespersonId", "groupId", "status");
CREATE INDEX "Customer_name_idx" ON "Customer"("name");
CREATE UNIQUE INDEX "DailyPlan_businessDate_key" ON "DailyPlan"("businessDate");
CREATE INDEX "DailyPlan_businessDate_result_idx" ON "DailyPlan"("businessDate", "result");
CREATE UNIQUE INDEX "Purchase_clientId_key" ON "Purchase"("clientId");
CREATE INDEX "Purchase_businessDate_salespersonId_groupId_status_idx" ON "Purchase"("businessDate", "salespersonId", "groupId", "status");
CREATE INDEX "Purchase_customerId_businessDate_idx" ON "Purchase"("customerId", "businessDate");
CREATE UNIQUE INDEX "Purchase_customerId_businessDate_key" ON "Purchase"("customerId", "businessDate");
CREATE UNIQUE INDEX "PayoutConfirmation_clientId_key" ON "PayoutConfirmation"("clientId");
CREATE INDEX "PayoutConfirmation_purchaseId_createdAt_idx" ON "PayoutConfirmation"("purchaseId", "createdAt");
CREATE INDEX "PayoutConfirmation_planId_idx" ON "PayoutConfirmation"("planId");
CREATE UNIQUE INDEX "DailyClose_businessDate_salespersonId_key" ON "DailyClose"("businessDate", "salespersonId");
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog"("entityType", "entityId", "createdAt");
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");
CREATE UNIQUE INDEX "SyncReceipt_clientOperationId_key" ON "SyncReceipt"("clientOperationId");
CREATE UNIQUE INDEX "SyncConflict_clientOperationId_key" ON "SyncConflict"("clientOperationId");
CREATE INDEX "SyncConflict_actorId_status_createdAt_idx" ON "SyncConflict"("actorId", "status", "createdAt");

ALTER TABLE "SalesGroup" ADD CONSTRAINT "SalesGroup_salespersonId_fkey" FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_salespersonId_fkey" FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "SalesGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyPlan" ADD CONSTRAINT "DailyPlan_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_salespersonId_fkey" FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "SalesGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayoutConfirmation" ADD CONSTRAINT "PayoutConfirmation_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DailyPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayoutConfirmation" ADD CONSTRAINT "PayoutConfirmation_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayoutConfirmation" ADD CONSTRAINT "PayoutConfirmation_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyClose" ADD CONSTRAINT "DailyClose_salespersonId_fkey" FOREIGN KEY ("salespersonId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SyncReceipt" ADD CONSTRAINT "SyncReceipt_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SyncConflict" ADD CONSTRAINT "SyncConflict_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
