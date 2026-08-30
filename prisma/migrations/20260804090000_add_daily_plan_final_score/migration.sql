ALTER TABLE "DailyPlan"
ADD COLUMN "finalScore" VARCHAR(5);

ALTER TABLE "DailyPlan"
ADD CONSTRAINT "DailyPlan_finalScore_format_check"
CHECK (
  "finalScore" IS NULL
  OR "finalScore" ~ '^(0|[1-9][0-9]?):(0|[1-9][0-9]?)$'
);
