ALTER TABLE "DailyClose"
  ADD COLUMN IF NOT EXISTS "regularSessionAmounts" JSONB;
