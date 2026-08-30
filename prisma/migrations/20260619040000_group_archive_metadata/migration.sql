ALTER TABLE "SalesGroup"
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "archivedReason" TEXT;

UPDATE "SalesGroup"
SET "archivedAt" = "updatedAt",
    "archivedReason" = COALESCE("archivedReason", '历史无效群')
WHERE "status" = 'ARCHIVED'
  AND "archivedAt" IS NULL;
