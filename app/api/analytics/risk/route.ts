import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import type { AuthUser } from "@/lib/auth";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { aggregateDailyPlanResultsByDate } from "@/lib/plan-sessions";
import { prisma } from "@/lib/prisma";
import { groupRiskAlerts, type RawRiskAlert as RiskAlert, type RiskScope } from "@/lib/risk-alerts";
import { buildThousandCustomerSet, hasPurchaseWithinDays, previousPositiveDailyAverageCents } from "@/lib/thousand-customers";

type PurchaseRow = {
  businessDate: Date;
  customerId: string;
  groupId: string;
  salespersonId: string;
  amountCents: bigint;
};

const handleSchema = z.object({
  alertKey: z.string().min(10).max(300),
});

function shanghaiNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { key: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

function settlementInfo(explicitDate?: string | null) {
  if (explicitDate) {
    const today = todayKey();
    const yesterday = dateKey(addDays(businessDate(today), -1));
    const dayLabel = explicitDate === today ? "今日" : explicitDate === yesterday ? "昨日" : "所选日期";
    const previousDayLabel = explicitDate === today ? "昨日" : explicitDate === yesterday ? "前日" : "前一日";
    return {
      date: businessDate(explicitDate),
      dateKey: explicitDate,
      previousDayLabel,
      dayLabel,
      reviewDateLabel: explicitDate,
      title: explicitDate === today ? "今日收盘复盘" : explicitDate === yesterday ? "昨日收盘复盘" : `${explicitDate}收盘复盘`,
      description: "所选日期收盘后仍需关注的问题",
      phase: "EXPLICIT_RECAP" as const,
      alertKeyDate: explicitDate,
    };
  }
  const now = shanghaiNow();
  if (now.hour < 19) {
    const key = dateKey(addDays(businessDate(now.key), -1));
    return {
      date: businessDate(key),
      dateKey: key,
      dayLabel: "昨日",
      previousDayLabel: "前日",
      reviewDateLabel: key,
      title: "昨日收盘复盘",
      description: "上一交易日收盘后仍需关注的问题",
      phase: "YESTERDAY_RECAP" as const,
      alertKeyDate: key,
    };
  }
  if (now.hour >= 21 && now.hour < 22) {
    return {
      date: businessDate(now.key),
      dateKey: now.key,
      dayLabel: "今日",
      previousDayLabel: "昨日",
      reviewDateLabel: now.key,
      title: "今日二次跟进提醒",
      description: "21点再次提醒今日仍未跟单的客户",
      phase: "SECOND_FOLLOW_UP" as const,
      alertKeyDate: `${now.key}:SECOND_FOLLOW_UP`,
    };
  }
  if (now.hour < 22) {
    return {
      date: businessDate(now.key),
      dateKey: now.key,
      dayLabel: "今日",
      previousDayLabel: "昨日",
      reviewDateLabel: now.key,
      title: "今日跟进提醒",
      description: "当前还未收盘，用于提醒销售及时跟进客户",
      phase: "FOLLOW_UP" as const,
      alertKeyDate: now.key,
    };
  }
  return {
    date: businessDate(now.key),
    dateKey: now.key,
    dayLabel: "今日",
    previousDayLabel: "昨日",
    reviewDateLabel: now.key,
    title: "今日收盘复盘",
    description: "今日收盘后需要复盘处理的问题",
    phase: "CLOSE_RECAP" as const,
    alertKeyDate: now.key,
  };
}

function dailyAmount(purchases: PurchaseRow[], key: string) {
  let total = 0n;
  for (const purchase of purchases) {
    if (dateKey(purchase.businessDate) === key) total += purchase.amountCents;
  }
  return total;
}

function dailyFollowers(purchases: PurchaseRow[], key: string) {
  const followers = new Set<string>();
  for (const purchase of purchases) {
    if (dateKey(purchase.businessDate) === key) followers.add(purchase.customerId);
  }
  return followers;
}

function activePool(purchases: PurchaseRow[], key: string) {
  const end = businessDate(key);
  const startKey = dateKey(addDays(end, -29));
  const pool = new Set<string>();
  for (const purchase of purchases) {
    const purchaseKey = dateKey(purchase.businessDate);
    if (purchaseKey >= startKey && purchaseKey <= key) pool.add(purchase.customerId);
  }
  return pool;
}

function followRate(purchases: PurchaseRow[], key: string) {
  const pool = activePool(purchases, key);
  const followers = dailyFollowers(purchases, key);
  return pool.size ? Number(((followers.size / pool.size) * 100).toFixed(2)) : 0;
}

function groupMetrics(purchases: PurchaseRow[], end: Date, totalCustomerCount: number) {
  const endKey = dateKey(end);
  const pool = activePool(purchases, endKey);
  const followers = dailyFollowers(purchases, endKey);
  const amount = dailyAmount(purchases, endKey);
  return {
    groupFollowRate: pool.size ? Number(((followers.size / pool.size) * 100).toFixed(2)) : 0,
    groupBaselineFollowRate: previousSevenAverageRate(purchases, end),
    groupFollowerCount: followers.size,
    groupActiveCustomerCount: pool.size,
    groupTotalCustomerCount: totalCustomerCount,
    groupCoverageRate: totalCustomerCount ? Number(((followers.size / totalCustomerCount) * 100).toFixed(2)) : 0,
    groupAmountCents: amount.toString(),
  };
}

function previousSevenAverageRate(purchases: PurchaseRow[], end: Date) {
  const rates = Array.from({ length: 7 }, (_, index) => followRate(purchases, dateKey(addDays(end, -(7 - index)))));
  return rates.some((rate) => rate > 0) ? Number((rates.reduce((sum, rate) => sum + rate, 0) / rates.length).toFixed(2)) : 0;
}

function planResultBefore(planMap: Map<string, string>, end: Date, offset: number) {
  return planMap.get(dateKey(addDays(end, -offset)));
}

function blackStreakBefore(planMap: Map<string, string>, end: Date) {
  let streak = 0;
  for (let offset = 1; offset <= 60; offset += 1) {
    if (planResultBefore(planMap, end, offset) !== "MISS") break;
    streak += 1;
  }
  return streak;
}

function dailyTotals(purchases: PurchaseRow[]) {
  const map = new Map<string, bigint>();
  for (const purchase of purchases) {
    const key = dateKey(purchase.businessDate);
    map.set(key, (map.get(key) ?? 0n) + purchase.amountCents);
  }
  return map;
}

function latestBaseAmount(purchases: PurchaseRow[], planMap: Map<string, string>, end: Date) {
  const endKey = dateKey(end);
  const totals = dailyTotals(purchases);

  let lastHit: string | null = null;
  for (let offset = 1; offset <= 60; offset += 1) {
    const key = dateKey(addDays(end, -offset));
    if (planMap.get(key) === "HIT") {
      lastHit = key;
      break;
    }
  }

  if (lastHit) {
    for (let day = addDays(businessDate(lastHit), 1); day <= end; day = addDays(day, 1)) {
      const key = dateKey(day);
      const amount = totals.get(key) ?? 0n;
      if (amount > 0n) return amount;
    }
  }

  const fallbackStart = dateKey(addDays(end, -29));
  let fallback: bigint | null = null;
  for (const [key, amount] of totals) {
    if (key >= fallbackStart && key <= endKey && amount > 0n && (fallback === null || amount < fallback)) fallback = amount;
  }
  return fallback ?? 0n;
}

function yuan(cents: bigint | string | number) {
  return `¥${(Number(cents) / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function prefix(meta: { salespersonName: string; groupName?: string; customerName?: string }, scope: RiskScope) {
  if (scope === "SALESPERSON") return meta.salespersonName;
  if (scope === "GROUP") return `${meta.salespersonName} · ${meta.groupName}`;
  return `${meta.groupName} · ${meta.customerName}`;
}

function aggregateAlerts({
  scope,
  meta,
  purchases,
  end,
  planMap,
  blackStreak,
  dayLabel,
}: {
  scope: "SALESPERSON" | "GROUP";
  meta: Omit<RiskAlert, "scope" | "type" | "reason"> & { salespersonName: string; groupName?: string };
  purchases: PurchaseRow[];
  end: Date;
  planMap: Map<string, string>;
  blackStreak: number;
  dayLabel: string;
}) {
  const alerts: RiskAlert[] = [];
  const endKey = dateKey(end);

  if (blackStreak > 0) {
    const actual = dailyAmount(purchases, endKey);
    const base = latestBaseAmount(purchases, planMap, end);
    const expected = base * (2n ** BigInt(blackStreak));
    if (base > 0n && actual < expected) {
      alerts.push({
        ...meta,
        scope,
        type: "AMOUNT",
        actualAmountCents: actual.toString(),
        expectedAmountCents: expected.toString(),
        blackStreak,
        reason: `${prefix(meta, scope)} 已连黑${blackStreak}期，${dayLabel}金额 ${yuan(actual)} 未达到预期 ${yuan(expected)}`,
      });
    }
  }
  return alerts;
}

function customerAlerts({
  meta,
  purchases,
  end,
  planMap,
  blackStreak,
  dayLabel,
  previousDayLabel,
  isThousandCustomer,
  thousandCustomerReason,
}: {
  meta: Omit<RiskAlert, "scope" | "type" | "reason"> & { groupName: string; customerName: string };
  purchases: PurchaseRow[];
  end: Date;
  planMap: Map<string, string>;
  blackStreak: number;
  dayLabel: string;
  previousDayLabel: string;
  isThousandCustomer?: boolean;
  thousandCustomerReason?: string;
}) {
  const alerts: RiskAlert[] = [];
  const endKey = dateKey(end);
  const previousKey = dateKey(addDays(end, -1));
  const actual = dailyAmount(purchases, endKey);
  const previousAmount = dailyAmount(purchases, previousKey);
  const thousandMeta = isThousandCustomer ? { isThousandCustomer, thousandCustomerReason } : {};
  const recentThousandCustomer = isThousandCustomer && hasPurchaseWithinDays(purchases, endKey, 10);

  if (actual === 0n && (previousAmount > 0n || recentThousandCustomer)) {
    alerts.push({
      ...meta,
      ...thousandMeta,
      scope: "CUSTOMER",
      type: "NO_FOLLOW",
      actualAmountCents: "0",
      blackStreak: blackStreak || undefined,
      reason: isThousandCustomer
        ? `${meta.groupName} · ${meta.customerName} 是千元客户，近10天有入金，${dayLabel}未跟单`
        : blackStreak > 0
        ? `${meta.groupName} · ${meta.customerName} 连黑${blackStreak}期后${dayLabel}未跟单`
        : `${meta.groupName} · ${meta.customerName} ${previousDayLabel}跟单，${dayLabel}未跟单`,
    });
    return alerts;
  }

  if (blackStreak > 0 && actual > 0n) {
    const base = latestBaseAmount(purchases, planMap, end);
    const expected = base * (2n ** BigInt(blackStreak));
    if (base > 0n && actual < expected) {
      alerts.push({
        ...meta,
        ...thousandMeta,
        scope: "CUSTOMER",
        type: "AMOUNT",
        actualAmountCents: actual.toString(),
        expectedAmountCents: expected.toString(),
        blackStreak,
        reason: `${meta.groupName} · ${meta.customerName} 连黑${blackStreak}期后${dayLabel}金额 ${yuan(actual)}，低于预期 ${yuan(expected)}`,
      });
    }
  } else if (isThousandCustomer && actual > 0n) {
    const expected = previousPositiveDailyAverageCents(purchases, endKey, 7);
    const threshold = (expected * 80n) / 100n;
    const gap = expected - actual;
    if (expected > 0n && actual < threshold && gap >= 10000n) {
      alerts.push({
        ...meta,
        ...thousandMeta,
        scope: "CUSTOMER",
        type: "AMOUNT",
        actualAmountCents: actual.toString(),
        expectedAmountCents: expected.toString(),
        reason: `${meta.groupName} · ${meta.customerName} 是千元客户，${dayLabel}金额 ${yuan(actual)} 低于近7天有入金日均值 ${yuan(expected)}`,
      });
    }
  }
  return alerts;
}

async function buildRiskSummary(user: AuthUser, explicitDate?: string | null) {
  const settlement = settlementInfo(explicitDate);
  const purchaseStart = addDays(settlement.date, -60);

  const salespeople = user.role === "SALESPERSON"
    ? [{ id: user.id, displayName: user.displayName }]
    : await prisma.user.findMany({
      where: { role: "SALESPERSON", active: true },
      select: { id: true, displayName: true },
      orderBy: { displayName: "asc" },
    });

  const salespersonIds = salespeople.map((salesperson) => salesperson.id);
  const [purchases, allHistoricalPurchases, plans, groups, customers] = await Promise.all([
    prisma.purchase.findMany({
      where: {
        businessDate: { gte: purchaseStart, lte: settlement.date },
        salespersonId: { in: salespersonIds },
        status: "ACTIVE",
      },
      select: { businessDate: true, customerId: true, groupId: true, salespersonId: true, amountCents: true },
    }),
    prisma.purchase.findMany({
      where: {
        salespersonId: { in: salespersonIds },
        status: "ACTIVE",
      },
      select: { businessDate: true, customerId: true, amountCents: true, status: true },
    }),
    prisma.dailyPlan.findMany({
      where: { businessDate: { gte: purchaseStart, lte: settlement.date } },
      select: { businessDate: true, result: true },
    }),
    prisma.salesGroup.findMany({
      where: { salespersonId: { in: salespersonIds }, status: "ACTIVE" },
      select: { id: true, name: true, salespersonId: true },
      orderBy: { name: "asc" },
    }),
    prisma.customer.findMany({
      where: { salespersonId: { in: salespersonIds }, status: "ACTIVE", group: { status: "ACTIVE" } },
      select: {
        id: true,
        name: true,
        groupId: true,
        salespersonId: true,
        group: { select: { name: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const planMap = aggregateDailyPlanResultsByDate(plans);
  const blackStreak = blackStreakBefore(planMap, settlement.date);
  const thousandCustomerIds = buildThousandCustomerSet(allHistoricalPurchases);
  const salesMap = new Map(salespeople.map((salesperson) => [salesperson.id, salesperson.displayName]));
  const groupMap = new Map(groups.map((group) => [group.id, group]));
  const purchasesBySalesperson = new Map<string, typeof purchases>();
  const purchasesByGroup = new Map<string, typeof purchases>();
  const purchasesByCustomer = new Map<string, typeof purchases>();
  for (const purchase of purchases) {
    const salespersonRows = purchasesBySalesperson.get(purchase.salespersonId);
    if (salespersonRows) salespersonRows.push(purchase);
    else purchasesBySalesperson.set(purchase.salespersonId, [purchase]);

    const groupRows = purchasesByGroup.get(purchase.groupId);
    if (groupRows) groupRows.push(purchase);
    else purchasesByGroup.set(purchase.groupId, [purchase]);

    const customerRows = purchasesByCustomer.get(purchase.customerId);
    if (customerRows) customerRows.push(purchase);
    else purchasesByCustomer.set(purchase.customerId, [purchase]);
  }
  const groupCustomerCounts = new Map<string, number>();
  for (const customer of customers) {
    groupCustomerCounts.set(customer.groupId, (groupCustomerCounts.get(customer.groupId) ?? 0) + 1);
  }
  const groupMetricMap = new Map<string, ReturnType<typeof groupMetrics>>();
  for (const group of groups) {
    groupMetricMap.set(group.id, groupMetrics(
      purchasesByGroup.get(group.id) ?? [],
      settlement.date,
      groupCustomerCounts.get(group.id) ?? 0,
    ));
  }
  const alerts: RiskAlert[] = [];

  if (user.role !== "SALESPERSON") {
    for (const salesperson of salespeople) {
      const scoped = purchasesBySalesperson.get(salesperson.id) ?? [];
      alerts.push(...aggregateAlerts({
        scope: "SALESPERSON",
        meta: { salespersonId: salesperson.id, salespersonName: salesperson.displayName },
        purchases: scoped,
        end: settlement.date,
        planMap,
        blackStreak,
        dayLabel: settlement.dayLabel,
      }));
    }
  }

  for (const group of groups) {
    const salespersonName = salesMap.get(group.salespersonId) ?? "销售";
    const scoped = purchasesByGroup.get(group.id) ?? [];
    alerts.push(...aggregateAlerts({
      scope: "GROUP",
      meta: { salespersonId: group.salespersonId, salespersonName, groupId: group.id, groupName: group.name, ...(groupMetricMap.get(group.id) ?? {}) },
      purchases: scoped,
      end: settlement.date,
      planMap,
      blackStreak,
      dayLabel: settlement.dayLabel,
    }));
  }

  for (const customer of customers) {
    const group = groupMap.get(customer.groupId);
    const scoped = purchasesByCustomer.get(customer.id) ?? [];
    const isThousandCustomer = thousandCustomerIds.has(customer.id);
    alerts.push(...customerAlerts({
      meta: {
        salespersonId: customer.salespersonId,
        salespersonName: salesMap.get(customer.salespersonId) ?? user.displayName,
        groupId: customer.groupId,
        groupName: group?.name ?? customer.group.name,
        customerId: customer.id,
        customerName: customer.name,
        ...(groupMetricMap.get(customer.groupId) ?? {}),
      },
      purchases: scoped,
      end: settlement.date,
      planMap,
      blackStreak,
      dayLabel: settlement.dayLabel,
      previousDayLabel: settlement.previousDayLabel,
      isThousandCustomer,
      thousandCustomerReason: isThousandCustomer ? "任意连续7天有效入金累计达到 ¥1,000" : undefined,
    }));
  }

  const groupedAlerts = groupRiskAlerts(settlement.alertKeyDate, alerts)
    .sort((a, b) => Number(Boolean(b.isThousandCustomer)) - Number(Boolean(a.isThousandCustomer)));
  const resolutionKeys = [...new Set(groupedAlerts.flatMap((alert) => [alert.key, ...alert.issueKeys]))];
  const resolutions = resolutionKeys.length
    ? await prisma.riskAlertResolution.findMany({
      where: { alertKey: { in: resolutionKeys } },
      select: { alertKey: true, handledAt: true, handledByName: true },
    })
    : [];
  const resolutionMap = new Map(resolutions.map((resolution) => [resolution.alertKey, resolution]));
  const resolutionFor = (alert: (typeof groupedAlerts)[number]) => {
    const groupedResolution = resolutionMap.get(alert.key);
    if (groupedResolution) return groupedResolution;
    const issueResolutions = alert.issueKeys
      .map((key) => resolutionMap.get(key))
      .filter((resolution): resolution is NonNullable<typeof resolution> => Boolean(resolution));
    if (alert.issueKeys.length === 1) return issueResolutions[0];
    return issueResolutions.length === alert.issueKeys.length ? issueResolutions[0] : undefined;
  };

  return {
    settlementDate: settlement.dateKey,
    dayLabel: settlement.dayLabel,
    reviewDateLabel: settlement.reviewDateLabel,
    title: settlement.title,
    description: settlement.description,
    phase: settlement.phase,
    groupStats: groups.map((group) => ({
      id: group.id,
      name: group.name,
      salespersonId: group.salespersonId,
      salespersonName: salesMap.get(group.salespersonId) ?? "销售",
      ...(groupMetricMap.get(group.id) ?? {}),
    })),
    alerts: groupedAlerts.map((alert) => {
      const resolution = resolutionFor(alert);
      return resolution ? { ...alert, handledAt: resolution.handledAt, handledByName: resolution.handledByName } : alert;
    }),
  };
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const url = new URL(request.url);
    return ok(await buildRiskSummary(user, url.searchParams.get("end")));
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    const input = handleSchema.parse(await request.json());
    const url = new URL(request.url);
    const summary = await buildRiskSummary(user, url.searchParams.get("end"));
    const alert = summary.alerts.find((item) => item.key === input.alertKey);
    if (!alert?.key) return fail("该风险提示不存在或当前账号无权处理", 404);

    const saved = await prisma.riskAlertResolution.upsert({
      where: { alertKey: alert.key },
      update: {
        reason: alert.reason,
        handledById: user.id,
        handledByName: user.displayName,
        handledAt: new Date(),
      },
      create: {
        alertKey: alert.key,
        settlementDate: businessDate(summary.settlementDate),
        scope: alert.scope,
        type: alert.type,
        salespersonId: alert.salespersonId,
        groupId: alert.groupId ?? null,
        customerId: alert.customerId ?? null,
        reason: alert.reason,
        handledById: user.id,
        handledByName: user.displayName,
      },
      select: { alertKey: true, handledAt: true, handledByName: true },
    });

    return ok({ ...alert, handledAt: saved.handledAt, handledByName: saved.handledByName });
  });
}
