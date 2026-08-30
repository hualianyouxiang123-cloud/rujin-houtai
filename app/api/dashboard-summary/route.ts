import type { NextRequest } from "next/server";
import { withAuth, ok } from "@/lib/api";
import { isAdminLike } from "@/lib/auth";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { calculateSalesCommissionCents } from "@/lib/money";
import { emptyRegularPaymentMethodTotals } from "@/lib/payment-methods";
import { buildRegularSessionAmounts } from "@/lib/daily-close";
import { normalizeVariantKey, sessionDisplayName } from "@/lib/plan-sessions";
import { pendingPayoutSummary } from "@/lib/payouts";
import { prisma } from "@/lib/prisma";

function monthStart(date: Date) {
  return businessDate(`${dateKey(date).slice(0, 7)}-01`);
}

function regularAmountCents(amountCents: bigint | null | undefined, specialTicketAmountCents: bigint | null | undefined) {
  const regular = (amountCents ?? 0n) - (specialTicketAmountCents ?? 0n);
  return regular > 0n ? regular : 0n;
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const today = businessDate(todayKey());
    const yesterday = addDays(today, -1);
    const salespersonId = user.role === "SALESPERSON" ? user.id : undefined;
    const currentMonthStart = monthStart(today);
    const [purchases, distinctFollowers, sessionPurchases, paymentMethodPurchases, plans, pendingPayout, pendingAdjustmentCount, latestCommissionReset] = await Promise.all([
      prisma.purchase.aggregate({
        where: { businessDate: today, status: "ACTIVE", ...(salespersonId ? { salespersonId } : {}) },
        _count: { _all: true },
        _sum: { amountCents: true, specialTicketAmountCents: true },
      }),
      prisma.purchase.findMany({
        where: { businessDate: today, status: "ACTIVE", ...(salespersonId ? { salespersonId } : {}) },
        select: { customerId: true },
        distinct: ["customerId"],
      }),
      prisma.purchase.groupBy({
        by: ["sessionKey", "variantKey"],
        where: { businessDate: today, status: "ACTIVE", ...(salespersonId ? { salespersonId } : {}) },
        _sum: {
          amountCents: true,
          specialTicketAmountCents: true,
          regularWechatAmountCents: true,
          regularDistributionAmountCents: true,
          regularAlipayAmountCents: true,
        },
        _count: { _all: true },
      }),
      prisma.purchase.aggregate({
        where: { businessDate: today, status: "ACTIVE", ...(salespersonId ? { salespersonId } : {}) },
        _sum: { regularWechatAmountCents: true, regularDistributionAmountCents: true, regularAlipayAmountCents: true },
      }),
      prisma.dailyPlan.findMany({
        where: { businessDate: { in: [yesterday, today] } },
        include: { createdBy: { select: { id: true, displayName: true } } },
      }),
      pendingPayoutSummary(salespersonId),
      isAdminLike(user.role) ? prisma.purchaseAdjustmentRequest.count({ where: { status: "PENDING" } }) : Promise.resolve(0),
      salespersonId
        ? prisma.salesCommissionReset.findFirst({
            where: { salespersonId, resetDate: { gte: currentMonthStart, lte: today } },
            orderBy: [{ resetDate: "desc" }, { createdAt: "desc" }],
          })
        : Promise.resolve(null),
    ]);
    const commissionPeriodStart = latestCommissionReset ? addDays(latestCommissionReset.resetDate, 1) : currentMonthStart;
    const [monthlyPerformance, monthlyPerformanceAdjustment] = salespersonId
      ? await Promise.all([
        prisma.purchase.aggregate({
          where: { salespersonId, status: "ACTIVE", businessDate: { gte: commissionPeriodStart, lte: today } },
          _sum: { amountCents: true },
        }),
        prisma.salesPerformanceAdjustment.aggregate({
          where: { salespersonId, businessDate: { gte: commissionPeriodStart, lte: today } },
          _sum: { amountCents: true },
        }),
      ])
      : [null, null];
    const monthlyPerformanceAdjustmentCents = monthlyPerformanceAdjustment?._sum.amountCents ?? 0n;
    const monthlyPerformanceCents = (monthlyPerformance?._sum.amountCents ?? 0n) + monthlyPerformanceAdjustmentCents;
    const todayPaymentMethodAmountCents = emptyRegularPaymentMethodTotals(0n);
    todayPaymentMethodAmountCents.WECHAT_TRANSFER = paymentMethodPurchases._sum.regularWechatAmountCents ?? 0n;
    todayPaymentMethodAmountCents.DISTRIBUTION_CODE = paymentMethodPurchases._sum.regularDistributionAmountCents ?? 0n;
    todayPaymentMethodAmountCents.ALIPAY = paymentMethodPurchases._sum.regularAlipayAmountCents ?? 0n;
    const todayPlans = plans
      .filter((plan) => dateKey(plan.businessDate) === dateKey(today))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.variantKey.localeCompare(b.variantKey) || a.createdAt.valueOf() - b.createdAt.valueOf());
    const yesterdayPlans = plans
      .filter((plan) => dateKey(plan.businessDate) === dateKey(yesterday))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.variantKey.localeCompare(b.variantKey) || a.createdAt.valueOf() - b.createdAt.valueOf());
    const sessionKey = (session: string, variant?: string | null) => `${session}:${normalizeVariantKey(variant)}`;
    const sessionPurchaseMap = new Map(sessionPurchases.map((row) => [sessionKey(row.sessionKey, row.variantKey), row]));
    const regularSessionAmounts = buildRegularSessionAmounts(
      sessionPurchases.map((row) => ({
        sessionKey: row.sessionKey,
        variantKey: row.variantKey,
        amountCents: row._sum.amountCents ?? 0n,
        specialTicketAmountCents: row._sum.specialTicketAmountCents ?? 0n,
      })),
      todayPlans,
    );
    const todaySessionAmountCents = regularSessionAmounts.map((session) => {
      const purchaseRow = sessionPurchaseMap.get(sessionKey(session.sessionKey, session.variantKey));
      return {
        ...session,
        sessionName: session.sessionName || sessionDisplayName({ sessionKey: session.sessionKey }),
        variantName: session.variantName,
        amountCents: purchaseRow?._sum.amountCents ?? 0n,
        specialTicketAmountCents: purchaseRow?._sum.specialTicketAmountCents ?? 0n,
        regularAmountCents: BigInt(session.amountCents),
        paymentMethodAmountCents: {
          WECHAT_TRANSFER: purchaseRow?._sum.regularWechatAmountCents ?? 0n,
          DISTRIBUTION_CODE: purchaseRow?._sum.regularDistributionAmountCents ?? 0n,
          ALIPAY: purchaseRow?._sum.regularAlipayAmountCents ?? 0n,
        },
        purchaseCount: purchaseRow?._count._all ?? 0,
      };
    });
    const todayRegularAmountCents = regularAmountCents(purchases._sum.amountCents, purchases._sum.specialTicketAmountCents);
    return ok({
      businessDate: dateKey(today),
      todayPurchaseCount: distinctFollowers.length,
      todayAmountCents: purchases._sum.amountCents ?? 0n,
      todayRegularAmountCents,
      todaySpecialTicketAmountCents: purchases._sum.specialTicketAmountCents ?? 0n,
      todaySessionAmountCents,
      todayPaymentMethodAmountCents,
      pendingPayoutCount: pendingPayout.pendingPayoutCount,
      pendingPayoutAmountCents: pendingPayout.pendingPayoutAmountCents,
      pendingPayoutBySalesperson: pendingPayout.bySalesperson,
      pendingAdjustmentCount,
      monthlyPerformanceCents,
      monthlyPerformanceAdjustmentCents,
      monthlyCommissionCents: calculateSalesCommissionCents(monthlyPerformanceCents),
      todayPlans,
      yesterdayPlans,
      todayPlan: todayPlans[0] ?? null,
      yesterdayPlan: yesterdayPlans[0] ?? null,
    });
  });
}
