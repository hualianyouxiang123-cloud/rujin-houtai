import { Prisma } from "@prisma/client";
import { calculatePayoutCents } from "./money";
import { customerMediaFlags, customerMediaUrl } from "./customer-media";
import { contextualPlanVariantLabel, multiVariantPlanSessions, planVariantMapKey } from "./plan-sessions";
import { prisma } from "./prisma";
import { purchaseRegularAmountCents } from "./purchase-amounts";

type PayoutRowsOptions = boolean | {
  actionableOnly?: boolean;
  businessDate?: string;
  includePaid?: boolean;
};

function normalizeOptions(options: PayoutRowsOptions) {
  return typeof options === "boolean" ? { actionableOnly: options } : options;
}

function payoutBusinessDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

export type PendingPayoutCandidate = {
  amountCents: bigint | number | string;
  specialTicketAmountCents: bigint | number | string;
  odds: { toString(): string } | string | number;
  paidCents: bigint | number | string;
  salespersonId?: string;
  salespersonName?: string;
};

export type PendingPayoutSalespersonSummary = {
  salespersonId: string;
  salespersonName: string;
  pendingPayoutCount: number;
  pendingPayoutAmountCents: bigint;
};

function pendingPayoutDifferenceCents(row: PendingPayoutCandidate) {
  const payoutBaseCents = purchaseRegularAmountCents(row);
  if (payoutBaseCents <= 0n) return 0n;
  const odds = typeof row.odds === "object" ? row.odds.toString() : row.odds;
  const differenceCents = calculatePayoutCents(payoutBaseCents, odds) - BigInt(row.paidCents);
  return differenceCents > 0n ? differenceCents : 0n;
}

export function summarizePendingPayoutCandidates(rows: PendingPayoutCandidate[]) {
  let pendingPayoutCount = 0;
  let pendingPayoutAmountCents = 0n;

  for (const row of rows) {
    const differenceCents = pendingPayoutDifferenceCents(row);
    if (differenceCents <= 0n) continue;
    pendingPayoutCount += 1;
    pendingPayoutAmountCents += differenceCents;
  }

  return { pendingPayoutCount, pendingPayoutAmountCents };
}

export function summarizePendingPayoutCandidatesBySalesperson(rows: PendingPayoutCandidate[]) {
  const summaries = new Map<string, PendingPayoutSalespersonSummary>();

  for (const row of rows) {
    if (!row.salespersonId || !row.salespersonName) continue;
    const differenceCents = pendingPayoutDifferenceCents(row);
    if (differenceCents <= 0n) continue;
    const summary = summaries.get(row.salespersonId) ?? {
      salespersonId: row.salespersonId,
      salespersonName: row.salespersonName,
      pendingPayoutCount: 0,
      pendingPayoutAmountCents: 0n,
    };
    summary.pendingPayoutCount += 1;
    summary.pendingPayoutAmountCents += differenceCents;
    summaries.set(row.salespersonId, summary);
  }

  return [...summaries.values()].sort((a, b) => {
    if (a.pendingPayoutAmountCents !== b.pendingPayoutAmountCents) {
      return a.pendingPayoutAmountCents > b.pendingPayoutAmountCents ? -1 : 1;
    }
    return a.salespersonName.localeCompare(b.salespersonName, "zh-CN");
  });
}

export async function pendingPayoutSummary(userId?: string) {
  const salespersonFilter = userId
    ? Prisma.sql`AND p."salespersonId" = ${userId}::uuid`
    : Prisma.sql``;
  const candidates = await prisma.$queryRaw<PendingPayoutCandidate[]>(Prisma.sql`
    SELECT
      p."amountCents",
      p."specialTicketAmountCents",
      p."salespersonId",
      u."displayName" AS "salespersonName",
      dp."odds",
      COALESCE(SUM(pc."amountCents"), 0)::bigint AS "paidCents"
    FROM "Purchase" p
    INNER JOIN "User" u ON u."id" = p."salespersonId"
    INNER JOIN "DailyPlan" dp
      ON dp."businessDate" = p."businessDate"
      AND dp."sessionKey" = p."sessionKey"
      AND dp."variantKey" = p."variantKey"
    LEFT JOIN "PayoutConfirmation" pc ON pc."purchaseId" = p."id"
    WHERE p."status" = 'ACTIVE'::"PurchaseStatus"
      AND dp."result" = 'HIT'::"PlanResult"
      AND dp."odds" IS NOT NULL
      ${salespersonFilter}
    GROUP BY p."id", p."amountCents", p."specialTicketAmountCents", p."salespersonId", u."displayName", dp."odds"
  `);
  return {
    ...summarizePendingPayoutCandidates(candidates),
    bySalesperson: summarizePendingPayoutCandidatesBySalesperson(candidates),
  };
}

export async function payoutRows(userId: string | undefined, portal: string, options: PayoutRowsOptions = false) {
  const { actionableOnly = false, businessDate, includePaid = false } = normalizeOptions(options);
  const purchases = await prisma.purchase.findMany({
    where: {
      status: "ACTIVE",
      ...(userId ? { salespersonId: userId } : {}),
      ...(businessDate ? { businessDate: payoutBusinessDate(businessDate) } : {}),
    },
    select: {
      id: true,
      clientId: true,
      businessDate: true,
      sessionKey: true,
      variantKey: true,
      amountCents: true,
      specialTicketAmountCents: true,
      note: true,
      status: true,
      version: true,
      createdAt: true,
      updatedAt: true,
      customer: { select: { id: true, name: true, remarkName: true, version: true } },
      salesperson: { select: { id: true, displayName: true } },
      group: { select: { id: true, name: true } },
      payouts: { select: { id: true, amountCents: true, createdAt: true } },
    },
    orderBy: [{ businessDate: "desc" }, { sessionKey: "asc" }, { variantKey: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: 10000,
  });
  const planDates = [...new Set(purchases.map((purchase) => purchase.businessDate.toISOString().slice(0, 10)))];
  const [plans, media] = await Promise.all([
    prisma.dailyPlan.findMany({
      where: { businessDate: { in: planDates.map((date) => new Date(`${date}T00:00:00.000Z`)) } },
      orderBy: [{ businessDate: "desc" }, { sortOrder: "asc" }],
    }),
    customerMediaFlags([...new Set(purchases.map((purchase) => purchase.customer.id))]),
  ]);
  const multiVariantSessions = multiVariantPlanSessions(plans);
  const planMap = new Map(plans.map((plan) => [planVariantMapKey(plan.businessDate, plan.sessionKey, plan.variantKey), plan]));
  const rows = purchases.map((purchase) => {
    const storedPlan = planMap.get(planVariantMapKey(purchase.businessDate, purchase.sessionKey, purchase.variantKey));
    const plan = storedPlan ? {
      ...storedPlan,
      variantName: contextualPlanVariantLabel(storedPlan, multiVariantSessions),
    } : undefined;
    const autoPayoutBase = purchaseRegularAmountCents(purchase);
    const expected = plan?.result === "HIT" && plan.odds !== null && autoPayoutBase > 0n ? calculatePayoutCents(autoPayoutBase, plan.odds.toString()) : 0n;
    const paid = purchase.payouts.reduce((sum, payout) => sum + payout.amountCents, 0n);
    const difference = expected - paid;
    const payoutStatus = expected === 0n
      ? paid > 0n ? "OVERPAID" : "NONE"
      : difference === 0n ? "PAID" : difference > 0n ? paid > 0n ? "NEEDS_SUPPLEMENT" : "PENDING" : "OVERPAID";
    const flags = media.get(purchase.customer.id) ?? { wechat: false, alipay: false };
    return {
      ...purchase,
      customer: {
        ...purchase.customer,
        wechatQrUrl: flags.wechat ? customerMediaUrl(purchase.customer.id, "wechat", purchase.customer.version, portal) : null,
        alipayQrUrl: flags.alipay ? customerMediaUrl(purchase.customer.id, "alipay", purchase.customer.version, portal) : null,
      },
      plan,
      autoPayoutBaseCents: autoPayoutBase,
      expectedCents: expected,
      paidCents: paid,
      differenceCents: difference,
      payoutStatus,
    };
  });
  const actionableRows = rows.filter((row) => row.payoutStatus === "PENDING" || row.payoutStatus === "NEEDS_SUPPLEMENT");
  if (actionableOnly) return actionableRows;
  if (businessDate && includePaid) return rows.filter((row) => row.expectedCents > 0n && row.payoutStatus !== "NONE");
  return rows;
}
