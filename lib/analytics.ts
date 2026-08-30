import { addDays, dateKey } from "./dates";
import { aggregateDailyPlanResultsByDate, contextualPlanVariantLabel, multiVariantPlanSessions, normalizeVariantKey, planVariantMapKey, sessionDisplayName, sortPlanSessions } from "./plan-sessions";

export type AnalyticsPurchase = {
  businessDate: Date | string;
  customerId: string;
  amountCents: bigint | number | string;
  specialTicketAmountCents?: bigint | number | string | null;
  sessionKey?: string | null;
  variantKey?: string | null;
  status: "ACTIVE" | "VOIDED";
};

export type AnalyticsPlan = {
  businessDate: Date | string;
  title?: string | null;
  result: "PENDING" | "HIT" | "MISS";
  sessionKey?: string | null;
  sessionName?: string | null;
  variantKey?: string | null;
  variantName?: string | null;
  sortOrder?: number | null;
};

export type DailyTrendPlanSession = {
  sessionKey: string;
  sessionName: string;
  variantKey: string;
  variantName: string;
  title?: string;
  result: "PENDING" | "HIT" | "MISS";
};

export type DailyTrendSessionAmount = {
  sessionKey: string;
  sessionName: string;
  variantKey: string;
  variantName: string;
  amountCents: string;
  regularAmountCents: string;
  specialTicketAmountCents: string;
};

export type DailyTrend = {
  date: string;
  followerCount: number;
  activeCustomerCount: number;
  followRate: number;
  amountCents: string;
  regularAmountCents?: string;
  specialTicketAmountCents?: string;
  sessionAmounts?: DailyTrendSessionAmount[];
  averageCents: string;
  baselineFollowRate: number;
  baselineAmountCents: string;
  followRateDropPercent: number;
  amountDropPercent: number;
  rateRisk: boolean;
  amountRisk: boolean;
  result: "PENDING" | "HIT" | "MISS" | "NONE";
  resultLabel?: string;
  planSessions?: DailyTrendPlanSession[];
  streak: number;
  risk: boolean;
};

function cents(value: bigint | number | string | null | undefined) {
  return BigInt(value ?? 0);
}

function regularAmount(total: bigint, special: bigint) {
  const regular = total - special;
  return regular > 0n ? regular : 0n;
}

function planResultLabel(result: DailyTrendPlanSession["result"]) {
  if (result === "HIT") return "红";
  if (result === "MISS") return "黑";
  return "待定";
}

function dailyResultLabel(result: DailyTrend["result"], sessions: DailyTrendPlanSession[]) {
  if (!sessions.length) return "未设置";
  if (sessions.length === 1) return planResultLabel(sessions[0].result);
  if (sessions.some((session) => session.result === "PENDING")) return "待";
  if (sessions.every((session) => session.result === "HIT")) return sessions.length === 2 ? "双红" : `${sessions.length}红`;
  if (sessions.every((session) => session.result === "MISS")) return sessions.length === 2 ? "双黑" : `${sessions.length}黑`;
  if (sessions.some((session) => session.result === "HIT") && sessions.some((session) => session.result === "MISS")) {
    return sessions.map((session) => planResultLabel(session.result)).join("");
  }
  return result === "NONE" ? "未设置" : planResultLabel(result);
}

function streakResultForDay(result: DailyTrend["result"], sessions: DailyTrendPlanSession[]) {
  if (result === "HIT" || result === "MISS") return result;
  const latestSettledSession = [...sessions].reverse().find((session) => session.result === "HIT" || session.result === "MISS");
  return latestSettledSession?.result;
}

function settledResultsForDay(result: DailyTrend["result"], sessions: DailyTrendPlanSession[]) {
  if (sessions.length) {
    return sessions
      .map((session) => session.result)
      .filter((sessionResult): sessionResult is "HIT" | "MISS" => sessionResult === "HIT" || sessionResult === "MISS");
  }
  return result === "HIT" || result === "MISS" ? [result] : [];
}

export function buildDailyTrends(
  purchases: AnalyticsPurchase[],
  plans: AnalyticsPlan[],
  start: Date,
  end: Date,
  activeWindowDays = 30,
): DailyTrend[] {
  const purchasesByDate = new Map<string, AnalyticsPurchase[]>();
  for (const purchase of purchases) {
    if (purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    const rows = purchasesByDate.get(key);
    if (rows) rows.push(purchase);
    else purchasesByDate.set(key, [purchase]);
  }
  const planMap = aggregateDailyPlanResultsByDate(plans);
  const multiVariantSessions = multiVariantPlanSessions([...plans, ...purchases]);
  const plansByDate = new Map<string, DailyTrendPlanSession[]>();
  for (const plan of sortPlanSessions(plans)) {
    const key = dateKey(plan.businessDate);
    const rows = plansByDate.get(key) ?? [];
    const variantName = contextualPlanVariantLabel(plan, multiVariantSessions);
    rows.push({
      sessionKey: plan.sessionKey ?? "default",
      sessionName: [sessionDisplayName(plan), variantName].filter(Boolean).join(" · "),
      variantKey: normalizeVariantKey(plan.variantKey),
      variantName,
      ...(plan.title ? { title: plan.title } : {}),
      result: plan.result,
    });
    plansByDate.set(key, rows);
  }
  const result: DailyTrend[] = [];
  const activeCustomerCounts = new Map<string, number>();
  let streak = 0;
  let previousResult: string | undefined;

  const activeWindow = Math.max(1, Math.floor(activeWindowDays));
  for (let day = addDays(start, -(activeWindow - 1)); day <= end; day = addDays(day, 1)) {
    const key = dateKey(day);
    const todayPurchases = purchasesByDate.get(key) ?? [];
    for (const purchase of todayPurchases) {
      activeCustomerCounts.set(purchase.customerId, (activeCustomerCounts.get(purchase.customerId) ?? 0) + 1);
    }

    const expiredPurchases = purchasesByDate.get(dateKey(addDays(day, -activeWindow))) ?? [];
    for (const purchase of expiredPurchases) {
      const nextCount = (activeCustomerCounts.get(purchase.customerId) ?? 0) - 1;
      if (nextCount > 0) activeCustomerCounts.set(purchase.customerId, nextCount);
      else activeCustomerCounts.delete(purchase.customerId);
    }

    if (day < start) continue;

    const followers = new Set<string>();
    let total = 0n;
    let totalSpecial = 0n;
    const sessionAmountMap = new Map<string, DailyTrendSessionAmount>();
    for (const purchase of todayPurchases) {
      followers.add(purchase.customerId);
      const purchaseTotal = cents(purchase.amountCents);
      const purchaseSpecial = cents(purchase.specialTicketAmountCents);
      const purchaseRegular = regularAmount(purchaseTotal, purchaseSpecial);
      const sessionKey = purchase.sessionKey ?? "default";
      const variantKey = normalizeVariantKey(purchase.variantKey);
      const amountKey = planVariantMapKey(key, sessionKey, variantKey);
      const variantName = contextualPlanVariantLabel(purchase, multiVariantSessions);
      const current = sessionAmountMap.get(amountKey) ?? {
        sessionKey,
        sessionName: [sessionDisplayName({ sessionKey }), variantName].filter(Boolean).join(" · "),
        variantKey,
        variantName,
        amountCents: "0",
        regularAmountCents: "0",
        specialTicketAmountCents: "0",
      };
      current.amountCents = (BigInt(current.amountCents) + purchaseTotal).toString();
      current.regularAmountCents = (BigInt(current.regularAmountCents) + purchaseRegular).toString();
      current.specialTicketAmountCents = (BigInt(current.specialTicketAmountCents) + purchaseSpecial).toString();
      sessionAmountMap.set(amountKey, current);
      total += purchaseTotal;
      totalSpecial += purchaseSpecial;
    }
    const planResult = planMap.get(key) ?? "NONE";
    const planSessions = plansByDate.get(key) ?? [];
    const sessionNameMap = new Map(planSessions.map((session) => [
      planVariantMapKey(key, session.sessionKey, session.variantKey),
      session.title ? `${session.sessionName} · ${session.title}` : session.sessionName,
    ]));
    const sessionOrderMap = new Map(planSessions.map((session, index) => [planVariantMapKey(key, session.sessionKey, session.variantKey), index]));
    const sessionAmounts = [...sessionAmountMap.values()]
      .map((session) => ({
        ...session,
        sessionName: sessionNameMap.get(planVariantMapKey(key, session.sessionKey, session.variantKey)) ?? session.sessionName,
      }))
      .sort((a, b) => (sessionOrderMap.get(planVariantMapKey(key, a.sessionKey, a.variantKey)) ?? 9999) - (sessionOrderMap.get(planVariantMapKey(key, b.sessionKey, b.variantKey)) ?? 9999) || a.sessionName.localeCompare(b.sessionName, "zh-CN"));
    const settledResults = settledResultsForDay(planResult, planSessions);
    for (const sessionResult of settledResults) {
      if (sessionResult === previousResult) streak += 1;
      else streak = 1;
      previousResult = sessionResult;
    }
    const dailyStreak = settledResults.length ? streak : 0;

    const baseline = result.slice(-7);
    const baselineRate = baseline.length
      ? baseline.reduce((sum, item) => sum + item.followRate, 0) / baseline.length
      : 0;
    const baselineAmount = baseline.length
      ? baseline.reduce((sum, item) => sum + Number(item.amountCents), 0) / baseline.length
      : 0;
    const activeCustomerCount = activeCustomerCounts.size;
    const followRate = activeCustomerCount ? followers.size / activeCustomerCount : 0;
    const followRatePercent = Number((followRate * 100).toFixed(2));
    result.push({
      date: key,
      followerCount: followers.size,
      activeCustomerCount,
      followRate: followRatePercent,
      amountCents: total.toString(),
      regularAmountCents: regularAmount(total, totalSpecial).toString(),
      specialTicketAmountCents: totalSpecial.toString(),
      sessionAmounts,
      averageCents: followers.size ? (total / BigInt(followers.size)).toString() : "0",
      baselineFollowRate: Number(baselineRate.toFixed(2)),
      baselineAmountCents: Math.round(baselineAmount).toString(),
      followRateDropPercent: 0,
      amountDropPercent: 0,
      rateRisk: false,
      amountRisk: false,
      result: planResult,
      resultLabel: dailyResultLabel(planResult, planSessions),
      planSessions,
      streak: dailyStreak,
      risk: false,
    });
  }
  return result;
}

export function customerFollowRate(purchases: AnalyticsPurchase[], end: Date, days: number) {
  const endKey = dateKey(end);
  const startKey = dateKey(addDays(end, -(days - 1)));
  const followed = new Set<string>();
  for (const purchase of purchases) {
    if (purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    if (key >= startKey && key <= endKey) followed.add(key);
  }
  return Number(((followed.size / days) * 100).toFixed(2));
}

export function customerEffectiveFollowRate(
  purchases: AnalyticsPurchase[],
  end: Date,
  days: number,
  activeSince?: Date | string,
) {
  const endKey = dateKey(end);
  const windowStartKey = dateKey(addDays(end, -(days - 1)));
  const activeSinceKey = activeSince ? dateKey(activeSince) : windowStartKey;
  const startKey = activeSinceKey > windowStartKey ? activeSinceKey : windowStartKey;
  const startMs = new Date(`${startKey}T00:00:00.000Z`).valueOf();
  const endMs = new Date(`${endKey}T00:00:00.000Z`).valueOf();
  const denominatorDays = Math.max(1, Math.floor((endMs - startMs) / 86400000) + 1);
  const followed = new Set<string>();
  for (const purchase of purchases) {
    if (purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    if (key >= startKey && key <= endKey) followed.add(key);
  }
  return {
    rate: Number(((followed.size / denominatorDays) * 100).toFixed(2)),
    denominatorDays,
  };
}

export type StreakBucket = `RED_${number}` | `BLACK_${number}`;

export type StreakImpact = {
  bucket: StreakBucket;
  samples: number;
  nextDayFollowRate: number;
};

export function buildStreakImpact(trends: DailyTrend[]): StreakImpact[] {
  const samples = new Map<StreakBucket, number[]>();
  for (let index = 0; index < trends.length - 1; index += 1) {
    const current = trends[index];
    const streakResult = streakResultForDay(current.result, current.planSessions ?? []);
    if (!streakResult) continue;
    const prefix = streakResult === "HIT" ? "RED" : "BLACK";
    const streak = Math.max(1, Math.floor(current.streak));
    const bucket = `${prefix}_${streak}` as StreakBucket;
    const next = trends[index + 1];
    const rates = samples.get(bucket);
    if (rates) rates.push(next.followRate);
    else samples.set(bucket, [next.followRate]);
  }
  return [...samples.entries()].map(([bucket, rates]) => ({
    bucket,
    samples: rates.length,
    nextDayFollowRate: Number((rates.reduce((sum, rate) => sum + rate, 0) / rates.length).toFixed(2)),
  }));
}

export function averageTrendFollowRate(trends: DailyTrend[]) {
  const valid = trends.filter((trend) => trend.activeCustomerCount > 0);
  return valid.length
    ? Number((valid.reduce((sum, trend) => sum + trend.followRate, 0) / valid.length).toFixed(2))
    : 0;
}

export function currentStreakBucket(trends: DailyTrend[]): StreakBucket | null {
  for (let index = trends.length - 1; index >= 0; index -= 1) {
    const trend = trends[index];
    const streakResult = streakResultForDay(trend.result, trend.planSessions ?? []);
    if (!streakResult) continue;
    const prefix = streakResult === "HIT" ? "RED" : "BLACK";
    const streak = Math.max(1, Math.floor(trend.streak));
    return `${prefix}_${streak}` as StreakBucket;
  }
  return null;
}
