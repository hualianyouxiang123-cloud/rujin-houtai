ALTER TABLE "DailyPlan"
ADD COLUMN "finalGoals" INTEGER;

ALTER TABLE "DailyPlan"
ADD CONSTRAINT "DailyPlan_finalGoals_nonnegative"
CHECK ("finalGoals" IS NULL OR "finalGoals" >= 0);
