ALTER TABLE "SalesGroup" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SalesGroup_deletedAt_idx" ON "SalesGroup"("deletedAt");
