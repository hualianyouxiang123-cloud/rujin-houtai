import type { Prisma } from "@prisma/client";
import { addDays, businessDate, dateKey, shanghaiDateTime } from "./dates";
import { contextualPlanVariantLabel, multiVariantPlanSessions, normalizeVariantKey } from "./plan-sessions";

type DailyCloseClient = Prisma.TransactionClient;

export type RegularSessionAmount = {
  sessionKey: string;
  sessionName: string;
  variantKey: string;
  variantName: string;
  sortOrder: number;
  amountCents: string;
};

export function buildRegularSessionAmounts(
  rows: Array<{ sessionKey: string; variantKey?: string | null; amountCents: bigint; specialTicketAmountCents: bigint | null }>,
  plans: Array<{ sessionKey: string; sessionName: string; variantKey?: string | null; variantName?: string | null; sortOrder: number }>,
) {
  const sessionTotals = new Map<string, bigint>();
  for (const row of rows) {
    const special = row.specialTicketAmountCents ?? 0n;
    const regular = row.amountCents > special ? row.amountCents - special : 0n;
    const key = `${row.sessionKey}:${normalizeVariantKey(row.variantKey)}`;
    sessionTotals.set(key, (sessionTotals.get(key) ?? 0n) + regular);
  }
  const planMap = new Map(plans.map((plan) => [`${plan.sessionKey}:${normalizeVariantKey(plan.variantKey)}`, plan]));
  const multiVariantSessions = multiVariantPlanSessions([
    ...plans,
    ...rows.map((row) => ({ sessionKey: row.sessionKey, variantKey: row.variantKey })),
  ]);
  const sessionKeys = new Set([...planMap.keys(), ...sessionTotals.keys()]);
  return [...sessionKeys].map((key) => {
    const plan = planMap.get(key);
    const separator = key.lastIndexOf(":");
    const sessionKey = key.slice(0, separator);
    const variantKey = key.slice(separator + 1);
    return {
      sessionKey,
      sessionName: plan?.sessionName ?? (sessionKey === "default" ? "默认场次" : sessionKey),
      variantKey,
      variantName: contextualPlanVariantLabel(plan ?? { sessionKey, variantKey }, multiVariantSessions),
      sortOrder: plan?.sortOrder ?? Number.MAX_SAFE_INTEGER,
      amountCents: String(sessionTotals.get(key) ?? 0n),
    };
  }).sort((left, right) => left.sortOrder - right.sortOrder
    || left.sessionName.localeCompare(right.sessionName, "zh-CN")
    || left.variantKey.localeCompare(right.variantKey));
}

export function dailyCloseWindow(now = new Date()) {
  const current = shanghaiDateTime(now);
  const currentDate = businessDate(current.date);
  const eligibleDate = current.hour >= 11 ? currentDate : addDays(currentDate, -1);
  const nextRolloverDate = current.hour >= 11 ? addDays(currentDate, 1) : currentDate;
  const nextRolloverAt = new Date(Date.UTC(
    nextRolloverDate.getUTCFullYear(),
    nextRolloverDate.getUTCMonth(),
    nextRolloverDate.getUTCDate(),
    3,
    0,
    0,
  ));
  return {
    eligibleDate,
    eligibleDateKey: dateKey(eligibleDate),
    nextRolloverAt,
  };
}

export async function resolveDailyCloseTarget(tx: DailyCloseClient, salespersonId: string, now = new Date()) {
  const window = dailyCloseWindow(now);
  const [purchaseDates, closes] = await Promise.all([
    tx.purchase.groupBy({
      by: ["businessDate"],
      where: { salespersonId, businessDate: { lte: window.eligibleDate } },
      _count: { _all: true },
      orderBy: { businessDate: "asc" },
    }),
    tx.dailyClose.findMany({
      where: { salespersonId, businessDate: { lte: window.eligibleDate } },
      select: { businessDate: true, status: true, changedAfterConfirmation: true },
    }),
  ]);
  const protectedDates = new Set(closes.filter(isProtectedDailyClose).map((close) => dateKey(close.businessDate)));
  const oldestUnconfirmed = purchaseDates
    .map((row) => dateKey(row.businessDate))
    .find((date) => !protectedDates.has(date));
  return {
    ...window,
    activeDateKey: oldestUnconfirmed ?? window.eligibleDateKey,
  };
}

export class DailyCloseConfirmedError extends Error {
  constructor() {
    super("该日期账目刚刚完成确认，请刷新后重新提交审批");
    this.name = "DailyCloseConfirmedError";
  }
}

export function isProtectedDailyClose(close: { status: "PENDING" | "CONFIRMED"; changedAfterConfirmation: boolean } | null | undefined) {
  return close?.status === "CONFIRMED" || Boolean(close?.changedAfterConfirmation);
}

export async function lockDailyClose(tx: DailyCloseClient, salespersonId: string, businessDate: Date) {
  const key = `${salespersonId}:${dateKey(businessDate)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

export async function lockDailyCloseQueue(tx: DailyCloseClient, salespersonId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`daily-close-queue:${salespersonId}`}))`;
}

export async function lockDailyCloses(tx: DailyCloseClient, entries: Array<{ salespersonId: string; businessDate: Date }>) {
  const unique = new Map(entries.map((entry) => [
    `${entry.salespersonId}:${dateKey(entry.businessDate)}`,
    entry,
  ]));
  for (const [, entry] of [...unique.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    await lockDailyClose(tx, entry.salespersonId, entry.businessDate);
  }
}

export async function assertDailyCloseUnconfirmedAfterLock(tx: DailyCloseClient, salespersonId: string, businessDate: Date) {
  const close = await tx.dailyClose.findUnique({
    where: { businessDate_salespersonId: { businessDate, salespersonId } },
    select: { status: true, changedAfterConfirmation: true },
  });
  if (isProtectedDailyClose(close)) throw new DailyCloseConfirmedError();
}

export async function assertDailyCloseUnconfirmed(tx: DailyCloseClient, salespersonId: string, businessDate: Date) {
  await lockDailyClose(tx, salespersonId, businessDate);
  await assertDailyCloseUnconfirmedAfterLock(tx, salespersonId, businessDate);
}

export async function dailyCloseSnapshot(tx: DailyCloseClient, salespersonId: string, businessDate: Date) {
  const [rows, plans] = await Promise.all([
    tx.purchase.findMany({
      where: { salespersonId, businessDate, status: "ACTIVE" },
      select: {
        customerId: true,
        sessionKey: true,
        variantKey: true,
        amountCents: true,
        specialTicketAmountCents: true,
        regularWechatAmountCents: true,
        regularDistributionAmountCents: true,
        regularAlipayAmountCents: true,
      },
    }),
    tx.dailyPlan.findMany({
      where: { businessDate },
      select: { sessionKey: true, sessionName: true, variantKey: true, variantName: true, sortOrder: true },
      orderBy: [{ sortOrder: "asc" }, { sessionName: "asc" }, { variantKey: "asc" }],
    }),
  ]);
  let receivedAmountCents = 0n;
  let regularAmountCents = 0n;
  let specialTicketAmountCents = 0n;
  let regularWechatAmountCents = 0n;
  let regularDistributionAmountCents = 0n;
  let regularAlipayAmountCents = 0n;
  const customers = new Set<string>();
  for (const row of rows) {
    const special = row.specialTicketAmountCents ?? 0n;
    const regular = row.amountCents > special ? row.amountCents - special : 0n;
    customers.add(row.customerId);
    receivedAmountCents += row.amountCents;
    regularAmountCents += regular;
    specialTicketAmountCents += special;
    regularWechatAmountCents += row.regularWechatAmountCents;
    regularDistributionAmountCents += row.regularDistributionAmountCents;
    regularAlipayAmountCents += row.regularAlipayAmountCents;
  }
  const regularSessionAmounts = buildRegularSessionAmounts(rows, plans);
  return {
    purchaseCount: customers.size,
    receivedAmountCents,
    regularAmountCents,
    specialTicketAmountCents,
    regularWechatAmountCents,
    regularDistributionAmountCents,
    regularAlipayAmountCents,
    regularSessionAmounts,
  };
}

export async function markDailyCloseChangedAfterLock(tx: DailyCloseClient, salespersonId: string, businessDate: Date) {
  await tx.dailyClose.updateMany({
    where: {
      salespersonId,
      businessDate,
      OR: [{ status: "CONFIRMED" }, { changedAfterConfirmation: true }],
    },
    data: {
      status: "CONFIRMED",
      changedAfterConfirmation: true,
      reopenedAt: new Date(),
      version: { increment: 1 },
    },
  });
}

export async function markDailyCloseChanged(tx: DailyCloseClient, salespersonId: string, businessDate: Date) {
  await lockDailyClose(tx, salespersonId, businessDate);
  await markDailyCloseChangedAfterLock(tx, salespersonId, businessDate);
}
