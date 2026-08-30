export function normalizeFinalScore(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;

  const normalized = text
    .replace(/\s+/g, "")
    .replace(/[：﹕-]/g, ":");
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(normalized);
  if (!match) throw new Error("最终比分格式应为 2:1");

  const home = Number(match[1]);
  const away = Number(match[2]);
  if (home > 99 || away > 99) throw new Error("双方比分必须在 0 到 99 之间");
  return `${home}:${away}`;
}

type PlanScore = { finalScore?: string | null };

export function planFormFinalScore(plan?: PlanScore | null, sessionPlan?: PlanScore | null, isNewVariant = false) {
  if (plan) return plan.finalScore ?? "";
  if (isNewVariant) return "";
  return sessionPlan?.finalScore ?? "";
}

export function resolvedPlanFinalScore(
  result: "PENDING" | "HIT" | "MISS",
  input: string | null | undefined,
  existing: string | null = null,
) {
  if (result === "PENDING") return null;
  return input === undefined ? existing : input;
}
