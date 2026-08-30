import { dateKey } from "./dates";

export const DEFAULT_SESSION_KEY = "default";
export const DEFAULT_SESSION_NAME = "默认场次";
export const DEFAULT_VARIANT_KEY = "A";
export const DEFAULT_VARIANT_NAME = "保守";
// 当前业务按“每个场次一个方案”运行。保留原有 variant 数据结构，
// 以后需要恢复多方案时只需重新打开这个能力，不必迁移历史数据。
export const MULTI_VARIANT_PLANS_ENABLED = false;

export type PlanSessionLike = {
  businessDate?: Date | string;
  sessionKey?: string | null;
  sessionName?: string | null;
  variantKey?: string | null;
  variantName?: string | null;
  sortOrder?: number | null;
};

export type PlanResultLike = PlanSessionLike & {
  result: "PENDING" | "HIT" | "MISS";
};

export function normalizeSessionKey(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return DEFAULT_SESSION_KEY;
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || DEFAULT_SESSION_KEY;
}

export function normalizeVariantKey(value: unknown) {
  const raw = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!raw) return DEFAULT_VARIANT_KEY;
  return raw
    .replace(/[^A-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20) || DEFAULT_VARIANT_KEY;
}

export function sessionDisplayName(value: PlanSessionLike | null | undefined) {
  const name = value?.sessionName?.trim();
  if (name) return name;
  return value?.sessionKey && value.sessionKey !== DEFAULT_SESSION_KEY ? value.sessionKey : DEFAULT_SESSION_NAME;
}

export function sessionMapKey(date: Date | string, sessionKey: string | null | undefined) {
  return `${dateKey(date)}:${normalizeSessionKey(sessionKey)}`;
}

export function planVariantMapKey(
  date: Date | string,
  sessionKey: string | null | undefined,
  variantKey: string | null | undefined,
) {
  return `${sessionMapKey(date, sessionKey)}:${normalizeVariantKey(variantKey)}`;
}

export function variantDisplayName(value: PlanSessionLike | null | undefined) {
  const name = value?.variantName?.trim();
  return name || "";
}

export function planVariantLabel(value: PlanSessionLike | null | undefined) {
  const key = normalizeVariantKey(value?.variantKey);
  const name = variantDisplayName(value);
  return name ? `${key}方案 · ${name}` : `${key}方案`;
}

function planSessionIdentity(value: PlanSessionLike) {
  return value.businessDate
    ? sessionMapKey(value.businessDate, value.sessionKey)
    : normalizeSessionKey(value.sessionKey);
}

export function multiVariantPlanSessions(items: PlanSessionLike[]) {
  const variantsBySession = new Map<string, Set<string>>();
  for (const item of items) {
    const key = planSessionIdentity(item);
    const variants = variantsBySession.get(key) ?? new Set<string>();
    variants.add(normalizeVariantKey(item.variantKey));
    variantsBySession.set(key, variants);
  }
  return new Set([...variantsBySession.entries()]
    .filter(([, variants]) => variants.size > 1)
    .map(([key]) => key));
}

export function contextualPlanVariantLabel(
  value: PlanSessionLike | null | undefined,
  multiVariantSessions: ReadonlySet<string>,
) {
  if (!value || !multiVariantSessions.has(planSessionIdentity(value))) return "";
  return planVariantLabel(value);
}

export function sortPlanSessions<T extends PlanSessionLike>(items: T[]) {
  return [...items].sort((a, b) => {
    const dateDiff = (a.businessDate ? dateKey(a.businessDate) : "").localeCompare(b.businessDate ? dateKey(b.businessDate) : "");
    if (dateDiff) return dateDiff;
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      || sessionDisplayName(a).localeCompare(sessionDisplayName(b), "zh-CN")
      || normalizeSessionKey(a.sessionKey).localeCompare(normalizeSessionKey(b.sessionKey))
      || normalizeVariantKey(a.variantKey).localeCompare(normalizeVariantKey(b.variantKey));
  });
}

export function aggregateDailyPlanResult(plans: PlanResultLike[]) {
  if (!plans.length) return "NONE" as const;
  if (plans.some((plan) => plan.result === "PENDING")) return "PENDING" as const;
  const settled = plans.map((plan) => plan.result);
  if (settled.every((result) => result === "HIT")) return "HIT" as const;
  if (settled.every((result) => result === "MISS")) return "MISS" as const;
  return "PENDING" as const;
}

export function aggregateDailyPlanResultsByDate(plans: PlanResultLike[]) {
  const grouped = new Map<string, PlanResultLike[]>();
  for (const plan of plans) {
    if (!plan.businessDate) continue;
    const key = dateKey(plan.businessDate);
    const rows = grouped.get(key);
    if (rows) rows.push(plan);
    else grouped.set(key, [plan]);
  }
  return new Map([...grouped.entries()].map(([key, rows]) => [key, aggregateDailyPlanResult(rows)]));
}
