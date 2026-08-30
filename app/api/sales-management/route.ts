import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canApproveAdjustments, canResetSalesManagement, isAdminLike } from "@/lib/auth";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { buildRegularSessionAmounts, isProtectedDailyClose, lockDailyCloses, markDailyCloseChangedAfterLock } from "@/lib/daily-close";
import { jsonSafe } from "@/lib/json";
import { calculateSalesCommissionCents } from "@/lib/money";
import { emptyRegularPaymentMethodTotals, type RegularPaymentMethod } from "@/lib/payment-methods";
import { contextualPlanVariantLabel, multiVariantPlanSessions, planVariantMapKey, sessionDisplayName } from "@/lib/plan-sessions";
import { prisma } from "@/lib/prisma";
import { adjustmentStaleReason } from "@/lib/purchase-adjustments";
import { purchaseOwnerData, purchaseOwnerMatches } from "@/lib/purchase-ownership";
import { buildCommissionBaseMap } from "@/lib/sales-performance";
import { nextPurchaseVoidState } from "@/lib/purchase-void";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("RESET_COMMISSION"),
    salespersonId: z.string().uuid(),
    resetDate: z.string().optional(),
    confirm: z.literal(true),
  }),
  z.object({
    action: z.literal("RESET_COMPANY_REVENUE"),
    resetDate: z.string().optional(),
    confirm: z.literal(true),
  }),
  z.object({
    action: z.literal("RESET_ALL_MONTHLY_SALES"),
    resetDate: z.string().optional(),
    confirm: z.literal(true),
  }),
  z.object({
    action: z.literal("APPROVE_ADJUSTMENT"),
    requestId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("REJECT_ADJUSTMENT"),
    requestId: z.string().uuid(),
  }),
]);

function closeStatus(close: { status: "PENDING" | "CONFIRMED"; changedAfterConfirmation: boolean } | null | undefined, hasRecords: boolean) {
  if (!hasRecords) return "NO_DATA";
  if (close?.changedAfterConfirmation) return "CHANGED_AFTER_CONFIRMATION";
  if (isProtectedDailyClose(close)) return "CONFIRMED";
  return "UNCONFIRMED";
}

const regularSessionAmountsSchema = z.array(z.object({
  sessionKey: z.string(),
  sessionName: z.string(),
  variantKey: z.string().optional(),
  variantName: z.string().optional(),
  sortOrder: z.number(),
  amountCents: z.string().regex(/^\d+$/),
}));

function confirmedSessionAmounts(value: unknown) {
  const parsed = regularSessionAmountsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function monthStart(date: Date) {
  return businessDate(`${dateKey(date).slice(0, 7)}-01`);
}

function addMonths(date: Date, offset: number) {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  copy.setUTCMonth(copy.getUTCMonth() + offset);
  return businessDate(`${copy.getUTCFullYear()}-${String(copy.getUTCMonth() + 1).padStart(2, "0")}-01`);
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!isAdminLike(user.role)) return fail("无权查看销售管理", 403);
    const url = new URL(request.url);
    const date = businessDate(url.searchParams.get("date") ?? todayKey());
    const detailSalespersonId = url.searchParams.get("detailSalespersonId");
    if (detailSalespersonId) {
      const parsed = z.string().uuid().safeParse(detailSalespersonId);
      if (!parsed.success) return fail("销售无效", 400);
      const purchases = await prisma.purchase.findMany({
        where: { businessDate: date, salespersonId: parsed.data, status: "ACTIVE" },
        select: {
          id: true,
          salespersonId: true,
          businessDate: true,
          sessionKey: true,
          variantKey: true,
          amountCents: true,
          specialTicketAmountCents: true,
          regularPaymentMethod: true,
          regularWechatAmountCents: true,
          regularDistributionAmountCents: true,
          regularAlipayAmountCents: true,
          note: true,
          createdAt: true,
          updatedAt: true,
          customer: { select: { id: true, name: true, remarkName: true } },
          group: { select: { id: true, name: true } },
        },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      });
      const plans = await prisma.dailyPlan.findMany({
        where: { businessDate: date },
        select: { businessDate: true, sessionKey: true, sessionName: true, variantKey: true, variantName: true },
      });
      const multiVariantSessions = multiVariantPlanSessions([...plans, ...purchases]);
      const planMap = new Map(plans.map((plan) => [planVariantMapKey(plan.businessDate, plan.sessionKey, plan.variantKey), plan]));
      return ok({
        date: dateKey(date),
        salespersonId: parsed.data,
        purchases: purchases.map((purchase) => ({
          ...purchase,
          sessionName: sessionDisplayName(planMap.get(planVariantMapKey(purchase.businessDate, purchase.sessionKey, purchase.variantKey)) ?? { sessionKey: purchase.sessionKey }),
          variantName: contextualPlanVariantLabel(planMap.get(planVariantMapKey(purchase.businessDate, purchase.sessionKey, purchase.variantKey)) ?? purchase, multiVariantSessions),
        })),
      });
    }

    const salespeople = await prisma.user.findMany({
      where: {
        role: "SALESPERSON",
        OR: [
          { active: true },
          { groups: { some: { deletedAt: null } } },
          { customers: { some: { deletedAt: null } } },
          { purchases: { some: { businessDate: date, status: "ACTIVE" } } },
          { dailyCloses: { some: { businessDate: date } } },
          { adjustmentRequests: { some: { status: "PENDING" } } },
        ],
      },
      select: { id: true, displayName: true, username: true, portalSlug: true, active: true },
      orderBy: { displayName: "asc" },
    });
    const salespersonIds = salespeople.map((item) => item.id);

    const currentMonthStart = monthStart(date);
    const latestRevenueReset = await prisma.companyRevenueReset.findFirst({
      where: { resetDate: { gte: currentMonthStart, lte: date } },
      orderBy: [{ resetDate: "desc" }, { createdAt: "desc" }],
    });
    const revenuePeriodStart = latestRevenueReset ? addDays(latestRevenueReset.resetDate, 1) : currentMonthStart;
    const revenueWhere = { businessDate: { gte: revenuePeriodStart, lte: date }, status: "ACTIVE" as const };

    const [
      closes,
      dailyRecordCounts,
      todayGroups,
      dailyPlans,
      dailySessionGroups,
      resets,
      commissionPurchases,
      commissionAdjustments,
      pendingRequests,
      groupCounts,
      customerCounts,
      activeCustomersThisMonthCounts,
      archivedThisMonthCounts,
      activeGroupsThisMonthCounts,
      archivedGroupsThisMonthCounts,
      revenueAggregate,
      revenueCustomers,
      dailyRevenueAggregate,
      dailyRevenueCustomers,
      dailyPaymentGroups,
      monthlyPurchaseDays,
      monthlyAdjustmentDays,
    ] = await Promise.all([
      prisma.dailyClose.findMany({ where: { businessDate: date, salespersonId: { in: salespersonIds } } }),
      prisma.purchase.groupBy({
        by: ["salespersonId"],
        where: { businessDate: date, salespersonId: { in: salespersonIds } },
        _count: { _all: true },
      }),
      prisma.purchase.groupBy({
        by: ["salespersonId"],
        where: { businessDate: date, salespersonId: { in: salespersonIds }, status: "ACTIVE" },
        _count: { _all: true },
        _sum: { amountCents: true, specialTicketAmountCents: true },
      }),
      prisma.dailyPlan.findMany({
        where: { businessDate: date },
        select: { sessionKey: true, sessionName: true, variantKey: true, variantName: true, sortOrder: true },
        orderBy: [{ sortOrder: "asc" }, { sessionName: "asc" }, { variantKey: "asc" }],
      }),
      prisma.purchase.groupBy({
        by: ["salespersonId", "sessionKey", "variantKey"],
        where: { businessDate: date, salespersonId: { in: salespersonIds }, status: "ACTIVE" },
        _sum: { amountCents: true, specialTicketAmountCents: true },
      }),
      prisma.salesCommissionReset.findMany({
        where: { salespersonId: { in: salespersonIds }, resetDate: { gte: currentMonthStart, lte: date } },
        orderBy: [{ salespersonId: "asc" }, { resetDate: "desc" }, { createdAt: "desc" }],
      }),
      prisma.purchase.findMany({
        where: { salespersonId: { in: salespersonIds }, status: "ACTIVE", businessDate: { gte: currentMonthStart, lte: date } },
        select: { salespersonId: true, businessDate: true, amountCents: true },
      }),
      prisma.salesPerformanceAdjustment.findMany({
        where: { salespersonId: { in: salespersonIds }, businessDate: { gte: currentMonthStart, lte: date } },
        select: { salespersonId: true, businessDate: true, amountCents: true },
      }),
      prisma.purchaseAdjustmentRequest.findMany({
        where: { status: "PENDING" },
        include: {
          salesperson: { select: { id: true, displayName: true } },
          customer: { select: { id: true, name: true } },
          group: { select: { id: true, name: true } },
          purchase: { select: { id: true, sessionKey: true, variantKey: true, amountCents: true, specialTicketAmountCents: true, regularPaymentMethod: true, regularWechatAmountCents: true, regularDistributionAmountCents: true, regularAlipayAmountCents: true, status: true, note: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.salesGroup.groupBy({
        by: ["salespersonId", "status"],
        where: { salespersonId: { in: salespersonIds }, deletedAt: null },
        _count: { _all: true },
      }),
      prisma.customer.groupBy({
        by: ["salespersonId", "status"],
        where: { salespersonId: { in: salespersonIds }, deletedAt: null },
        _count: { _all: true },
      }),
      prisma.customer.groupBy({
        by: ["salespersonId"],
        where: { salespersonId: { in: salespersonIds }, deletedAt: null, status: { not: "ARCHIVED" }, createdAt: { gte: monthStart(date) } },
        _count: { _all: true },
      }),
      prisma.customer.groupBy({
        by: ["salespersonId"],
        where: { salespersonId: { in: salespersonIds }, deletedAt: null, status: "ARCHIVED", archivedAt: { gte: monthStart(date) } },
        _count: { _all: true },
      }),
      prisma.salesGroup.groupBy({
        by: ["salespersonId"],
        where: { salespersonId: { in: salespersonIds }, deletedAt: null, status: { not: "ARCHIVED" }, createdAt: { gte: monthStart(date) } },
        _count: { _all: true },
      }),
      prisma.salesGroup.groupBy({
        by: ["salespersonId"],
        where: { salespersonId: { in: salespersonIds }, deletedAt: null, status: "ARCHIVED", archivedAt: { gte: monthStart(date) } },
        _count: { _all: true },
      }),
      prisma.purchase.aggregate({
        where: revenueWhere,
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      prisma.purchase.groupBy({
        by: ["customerId"],
        where: revenueWhere,
        _count: { _all: true },
      }),
      prisma.purchase.aggregate({
        where: { businessDate: date, status: "ACTIVE" },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      prisma.purchase.groupBy({
        by: ["customerId"],
        where: { businessDate: date, status: "ACTIVE" },
        _count: { _all: true },
      }),
      prisma.purchase.groupBy({
        by: ["salespersonId"],
        where: { businessDate: date, salespersonId: { in: salespersonIds }, status: "ACTIVE" },
        _sum: { regularWechatAmountCents: true, regularDistributionAmountCents: true, regularAlipayAmountCents: true },
      }),
      prisma.purchase.groupBy({
        by: ["salespersonId", "businessDate"],
        where: {
          salespersonId: { in: salespersonIds },
          status: "ACTIVE",
          businessDate: { gte: addMonths(date, -11), lte: date },
        },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      prisma.salesPerformanceAdjustment.groupBy({
        by: ["salespersonId", "businessDate"],
        where: {
          salespersonId: { in: salespersonIds },
          businessDate: { gte: addMonths(date, -11), lte: date },
        },
        _sum: { amountCents: true },
      }),
    ]);
    const distinctCurrentFollowers = await prisma.purchase.findMany({
      where: { businessDate: date, salespersonId: { in: salespersonIds }, status: "ACTIVE" },
      select: { salespersonId: true, customerId: true },
      distinct: ["salespersonId", "customerId"],
    });

    const closeMap = new Map(closes.map((item) => [item.salespersonId, item]));
    const dailyRecordCountMap = new Map(dailyRecordCounts.map((item) => [item.salespersonId, item._count._all]));
    const todayMap = new Map(todayGroups.map((item) => [item.salespersonId, item]));
    const currentFollowerCountMap = new Map<string, number>();
    for (const row of distinctCurrentFollowers) {
      currentFollowerCountMap.set(row.salespersonId, (currentFollowerCountMap.get(row.salespersonId) ?? 0) + 1);
    }
    const dailySessionMap = new Map<string, Array<{ sessionKey: string; variantKey: string; amountCents: bigint; specialTicketAmountCents: bigint }>>();
    for (const item of dailySessionGroups) {
      const sessions = dailySessionMap.get(item.salespersonId) ?? [];
      sessions.push({
        sessionKey: item.sessionKey,
        variantKey: item.variantKey,
        amountCents: item._sum.amountCents ?? 0n,
        specialTicketAmountCents: item._sum.specialTicketAmountCents ?? 0n,
      });
      dailySessionMap.set(item.salespersonId, sessions);
    }
    const sessionAmountsFor = (salespersonId: string) => buildRegularSessionAmounts(dailySessionMap.get(salespersonId) ?? [], dailyPlans);
    const resetMap = new Map<string, (typeof resets)[number]>();
    for (const reset of resets) {
      if (!resetMap.has(reset.salespersonId)) resetMap.set(reset.salespersonId, reset);
    }
    const commissionBaseMap = buildCommissionBaseMap({
      purchases: commissionPurchases,
      adjustments: commissionAdjustments,
      resets,
      currentMonthStart,
    });
    const commissionAdjustmentMap = buildCommissionBaseMap({
      purchases: [],
      adjustments: commissionAdjustments,
      resets,
      currentMonthStart,
    });

    const activeGroupCountMap = new Map<string, number>();
    const archivedGroupCountMap = new Map<string, number>();
    for (const count of groupCounts) {
      if (count.status !== "ARCHIVED") activeGroupCountMap.set(count.salespersonId, (activeGroupCountMap.get(count.salespersonId) ?? 0) + count._count._all);
      if (count.status === "ARCHIVED") archivedGroupCountMap.set(count.salespersonId, count._count._all);
    }

    const activeCustomerCountMap = new Map<string, number>();
    const archivedCustomerCountMap = new Map<string, number>();
    for (const count of customerCounts) {
      if (count.status !== "ARCHIVED") activeCustomerCountMap.set(count.salespersonId, (activeCustomerCountMap.get(count.salespersonId) ?? 0) + count._count._all);
      if (count.status === "ARCHIVED") archivedCustomerCountMap.set(count.salespersonId, count._count._all);
    }

    const activeCustomersThisMonthMap = new Map(activeCustomersThisMonthCounts.map((item) => [item.salespersonId, item._count._all]));
    const archivedThisMonthMap = new Map(archivedThisMonthCounts.map((item) => [item.salespersonId, item._count._all]));
    const activeGroupsThisMonthMap = new Map(activeGroupsThisMonthCounts.map((item) => [item.salespersonId, item._count._all]));
    const archivedGroupsThisMonthMap = new Map(archivedGroupsThisMonthCounts.map((item) => [item.salespersonId, item._count._all]));
    const dailyPaymentMap = new Map<string, Record<RegularPaymentMethod, bigint>>();
    for (const item of dailyPaymentGroups) {
      const totals = dailyPaymentMap.get(item.salespersonId) ?? emptyRegularPaymentMethodTotals(0n);
      totals.WECHAT_TRANSFER += item._sum.regularWechatAmountCents ?? 0n;
      totals.DISTRIBUTION_CODE += item._sum.regularDistributionAmountCents ?? 0n;
      totals.ALIPAY += item._sum.regularAlipayAmountCents ?? 0n;
      dailyPaymentMap.set(item.salespersonId, totals);
    }
    const monthlySalesMap = new Map<string, Map<string, { month: string; amountCents: bigint; purchaseCount: number }>>();
    for (const item of monthlyPurchaseDays) {
      const month = dateKey(item.businessDate).slice(0, 7);
      const salespersonMonths = monthlySalesMap.get(item.salespersonId) ?? new Map<string, { month: string; amountCents: bigint; purchaseCount: number }>();
      const current = salespersonMonths.get(month) ?? { month, amountCents: 0n, purchaseCount: 0 };
      current.amountCents += item._sum.amountCents ?? 0n;
      current.purchaseCount += item._count._all;
      salespersonMonths.set(month, current);
      monthlySalesMap.set(item.salespersonId, salespersonMonths);
    }
    for (const item of monthlyAdjustmentDays) {
      const month = dateKey(item.businessDate).slice(0, 7);
      const salespersonMonths = monthlySalesMap.get(item.salespersonId) ?? new Map<string, { month: string; amountCents: bigint; purchaseCount: number }>();
      const current = salespersonMonths.get(month) ?? { month, amountCents: 0n, purchaseCount: 0 };
      current.amountCents += item._sum.amountCents ?? 0n;
      salespersonMonths.set(month, current);
      monthlySalesMap.set(item.salespersonId, salespersonMonths);
    }

    const selectedMonth = dateKey(date).slice(0, 7);
    const rows = salespeople.map((salesperson) => {
      const close = closeMap.get(salesperson.id);
      const today = todayMap.get(salesperson.id);
      const reset = resetMap.get(salesperson.id);
      const commissionBase = commissionBaseMap.get(salesperson.id) ?? 0n;
      return {
        salespersonId: salesperson.id,
        salespersonName: salesperson.displayName,
        username: salesperson.username,
        portalSlug: salesperson.portalSlug,
        active: salesperson.active,
        status: closeStatus(close, (dailyRecordCountMap.get(salesperson.id) ?? 0) > 0),
        confirmedAt: close?.confirmedAt,
        confirmedCount: close?.purchaseCount ?? 0,
        confirmedAmountCents: close?.receivedAmountCents ?? 0n,
        confirmedRegularAmountCents: close?.regularAmountCents ?? null,
        confirmedSpecialTicketAmountCents: close?.specialTicketAmountCents ?? null,
        confirmedPaymentMethodAmountCents: close?.regularWechatAmountCents === null || close?.regularWechatAmountCents === undefined
          ? null
          : {
            WECHAT_TRANSFER: close.regularWechatAmountCents,
            DISTRIBUTION_CODE: close.regularDistributionAmountCents ?? 0n,
            ALIPAY: close.regularAlipayAmountCents ?? 0n,
          },
        confirmedSessionRegularAmounts: confirmedSessionAmounts(close?.regularSessionAmounts),
        changedAfterConfirmation: Boolean(close?.changedAfterConfirmation),
        reopenedAt: close?.reopenedAt,
        currentCount: currentFollowerCountMap.get(salesperson.id) ?? 0,
        currentAmountCents: today?._sum.amountCents ?? 0n,
        currentSpecialTicketAmountCents: today?._sum.specialTicketAmountCents ?? 0n,
        currentSessionRegularAmounts: sessionAmountsFor(salesperson.id),
        paymentMethodAmountCents: dailyPaymentMap.get(salesperson.id) ?? emptyRegularPaymentMethodTotals(0n),
        commissionBaseCents: commissionBase,
        commissionAdjustmentCents: commissionAdjustmentMap.get(salesperson.id) ?? 0n,
        commissionCents: calculateSalesCommissionCents(commissionBase),
        commissionResetDate: reset?.resetDate,
        activeGroupCount: activeGroupCountMap.get(salesperson.id) ?? 0,
        archivedGroupCount: archivedGroupCountMap.get(salesperson.id) ?? 0,
        activeGroupsThisMonthCount: activeGroupsThisMonthMap.get(salesperson.id) ?? 0,
        archivedGroupsThisMonthCount: archivedGroupsThisMonthMap.get(salesperson.id) ?? 0,
        activeCustomerCount: activeCustomerCountMap.get(salesperson.id) ?? 0,
        archivedCustomerCount: archivedCustomerCountMap.get(salesperson.id) ?? 0,
        activeCustomersThisMonthCount: activeCustomersThisMonthMap.get(salesperson.id) ?? 0,
        archivedThisMonthCustomerCount: archivedThisMonthMap.get(salesperson.id) ?? 0,
        purchases: [],
        monthlySales: [...(monthlySalesMap.get(salesperson.id)?.values() ?? [])]
          .filter((month) => month.month !== selectedMonth)
          .sort((a, b) => b.month.localeCompare(a.month)),
      };
    });

    return ok({
      date: dateKey(date),
      pendingAdjustmentCount: pendingRequests.length,
      companyRevenue: {
        amountCents: revenueAggregate._sum.amountCents ?? 0n,
        purchaseCount: revenueAggregate._count._all,
        customerCount: revenueCustomers.length,
        periodStartDate: dateKey(revenuePeriodStart),
        lastResetDate: latestRevenueReset ? dateKey(latestRevenueReset.resetDate) : null,
      },
      dailyRevenue: {
        businessDate: dateKey(date),
        amountCents: dailyRevenueAggregate._sum.amountCents ?? 0n,
        purchaseCount: dailyRevenueAggregate._count._all,
        customerCount: dailyRevenueCustomers.length,
      },
      rows,
      pendingRequests,
    });
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!isAdminLike(user.role)) return fail("无权处理销售管理", 403);
    const input = actionSchema.parse(await request.json());

    if ((input.action === "RESET_COMPANY_REVENUE" || input.action === "RESET_COMMISSION" || input.action === "RESET_ALL_MONTHLY_SALES") && !canResetSalesManagement(user.role)) {
      return fail("无权重置营业额或提成", 403);
    }
    if ((input.action === "APPROVE_ADJUSTMENT" || input.action === "REJECT_ADJUSTMENT") && !canApproveAdjustments(user.role)) {
      return fail("无权审批销售修改", 403);
    }

    if (input.action === "RESET_COMPANY_REVENUE") {
      const reset = await prisma.companyRevenueReset.create({
        data: {
          resetById: user.id,
          resetDate: businessDate(input.resetDate ?? todayKey()),
        },
      });
      await audit(request, user.id, "RESET", "CompanyRevenueReset", reset.id, undefined, reset);
      return ok(reset, { status: 201 });
    }

    if (input.action === "RESET_COMMISSION") {
      const salesperson = await prisma.user.findUniqueOrThrow({ where: { id: input.salespersonId } });
      if (salesperson.role !== "SALESPERSON") return fail("只能重置销售提成");
      const reset = await prisma.salesCommissionReset.create({
        data: {
          salespersonId: salesperson.id,
          resetById: user.id,
          resetDate: businessDate(input.resetDate ?? todayKey()),
          note: "管理员重置本月销售额和提成",
        },
      });
      await audit(request, user.id, "RESET", "SalesCommissionReset", reset.id, undefined, reset);
      return ok(reset, { status: 201 });
    }

    if (input.action === "RESET_ALL_MONTHLY_SALES") {
      const resetDate = businessDate(input.resetDate ?? todayKey());
      const salespeople = await prisma.user.findMany({
        where: {
          role: "SALESPERSON",
          OR: [
            { active: true },
            { groups: { some: {} } },
            { customers: { some: {} } },
            { purchases: { some: {} } },
            { dailyCloses: { some: {} } },
            { adjustmentRequests: { some: {} } },
            { commissionResets: { some: {} } },
          ],
        },
        select: { id: true },
      });
      const result = await prisma.$transaction(async (tx) => {
        const companyReset = await tx.companyRevenueReset.create({
          data: {
            resetById: user.id,
            resetDate,
          },
        });
        let commissionResetCount = 0;
        if (salespeople.length) {
          const commissionResets = await tx.salesCommissionReset.createMany({
            data: salespeople.map((salesperson) => ({
              salespersonId: salesperson.id,
              resetById: user.id,
              resetDate,
              note: "管理员重置全部销售本月销售额和提成",
            })),
          });
          commissionResetCount = commissionResets.count;
        }
        return { companyReset, salespersonCount: salespeople.length, commissionResetCount };
      });
      await audit(request, user.id, "RESET", "MonthlySalesReset", "ALL", undefined, result);
      return ok(result, { status: 201 });
    }

    const adjustment = await prisma.purchaseAdjustmentRequest.findUniqueOrThrow({
      where: { id: input.requestId },
      include: {
        purchase: true,
        customer: { select: { salespersonId: true, groupId: true } },
      },
    });
    if (adjustment.status !== "PENDING") return fail("该申请已经处理");

    if (input.action === "REJECT_ADJUSTMENT") {
      const rejected = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`purchase-adjustment:${adjustment.id}`}))`;
        const updateResult = await tx.purchaseAdjustmentRequest.updateMany({
          where: { id: adjustment.id, status: "PENDING" },
          data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
        });
        if (!updateResult.count) throw new Error("该申请已经处理");
        return tx.purchaseAdjustmentRequest.findUniqueOrThrow({ where: { id: adjustment.id } });
      });
      await audit(request, user.id, "REJECT", "PurchaseAdjustmentRequest", rejected.id, adjustment, rejected);
      return ok(rejected);
    }

    const staleReason = adjustment.purchaseId
      ? adjustmentStaleReason(adjustment.before, adjustment.purchase, adjustment.action)
      : null;
    if (staleReason) {
      const rejected = await prisma.purchaseAdjustmentRequest.update({
        where: { id: adjustment.id },
        data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
      });
      await audit(request, user.id, "AUTO_REJECT_STALE", "PurchaseAdjustmentRequest", rejected.id, adjustment, rejected);
      const message = staleReason === "VOIDED_PURCHASE"
        ? "原入金已经作废，该修改申请已自动失效"
        : staleReason === "VERSION_CHANGED"
          ? "原入金已经发生其他修改，该申请已自动失效"
          : "原入金记录不存在，该申请已自动失效";
      return fail(message, 409);
    }

    if (!purchaseOwnerMatches(adjustment, adjustment.customer)) {
      const rejected = await prisma.purchaseAdjustmentRequest.update({
        where: { id: adjustment.id },
        data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
      });
      await audit(request, user.id, "AUTO_REJECT_TRANSFERRED", "PurchaseAdjustmentRequest", rejected.id, adjustment, rejected);
      return fail("客户已经转移给其他销售，该申请已自动失效", 409);
    }

    if (!adjustment.amountCents && adjustment.action !== "VOID") return fail("申请缺少金额");

    const applied = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`purchase-adjustment:${adjustment.id}`}))`;
      const lockedRequest = await tx.purchaseAdjustmentRequest.findUniqueOrThrow({
        where: { id: adjustment.id },
        select: { status: true },
      });
      if (lockedRequest.status !== "PENDING") throw new Error("该申请已经处理");
      let purchase;
      const initialExisting = adjustment.purchaseId
        ? await tx.purchase.findUnique({ where: { id: adjustment.purchaseId } })
        : await tx.purchase.findUnique({
          where: {
            customerId_businessDate_sessionKey_variantKey: {
              customerId: adjustment.customerId,
              businessDate: adjustment.businessDate,
              sessionKey: adjustment.sessionKey,
              variantKey: adjustment.variantKey,
            },
          },
        });
      const affectedSalespersonIds = [...new Set([
        adjustment.salespersonId,
        initialExisting?.salespersonId,
      ].filter((value): value is string => Boolean(value)))];
      await lockDailyCloses(tx, affectedSalespersonIds.map((salespersonId) => ({
        salespersonId,
        businessDate: adjustment.businessDate,
      })));
      const existing = adjustment.purchaseId
        ? await tx.purchase.findUnique({ where: { id: adjustment.purchaseId } })
        : await tx.purchase.findUnique({
          where: {
            customerId_businessDate_sessionKey_variantKey: {
              customerId: adjustment.customerId,
              businessDate: adjustment.businessDate,
              sessionKey: adjustment.sessionKey,
              variantKey: adjustment.variantKey,
            },
          },
        });
      const currentCustomer = await tx.customer.findUniqueOrThrow({
        where: { id: adjustment.customerId },
        select: { salespersonId: true, groupId: true },
      });
      const lockedStaleReason = adjustment.purchaseId
        ? adjustmentStaleReason(adjustment.before, existing, adjustment.action)
        : null;
      if (lockedStaleReason || !purchaseOwnerMatches(adjustment, currentCustomer)) {
        const rejectedUpdate = await tx.purchaseAdjustmentRequest.updateMany({
          where: { id: adjustment.id, status: "PENDING" },
          data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
        });
        if (!rejectedUpdate.count) throw new Error("该申请已经处理");
        const reviewed = await tx.purchaseAdjustmentRequest.findUniqueOrThrow({ where: { id: adjustment.id } });
        return {
          purchase: null,
          reviewed,
          previousSalespersonId: existing?.salespersonId ?? null,
          rejectedReason: lockedStaleReason ?? "TRANSFERRED_CUSTOMER",
        };
      }

      if (adjustment.action === "VOID") {
        if (!existing) throw new Error("原购买记录不存在");
        const voidState = nextPurchaseVoidState(existing);
        purchase = await tx.purchase.update({
          where: { id: existing.id },
          data: {
            amountCents: voidState.amountCents,
            specialTicketAmountCents: voidState.specialTicketAmountCents,
            regularPaymentMethod: voidState.regularPaymentMethod,
            regularWechatAmountCents: voidState.regularWechatAmountCents,
            regularDistributionAmountCents: voidState.regularDistributionAmountCents,
            regularAlipayAmountCents: voidState.regularAlipayAmountCents,
            status: voidState.status,
            ...purchaseOwnerData(currentCustomer),
            version: { increment: 1 },
          },
        });
        await tx.specialTicketPayoutResolution.deleteMany({ where: { purchaseId: existing.id } });
      } else if (existing) {
        const hasAmountChange = adjustment.amountCents !== null && adjustment.amountCents !== undefined;
        purchase = await tx.purchase.update({
          where: { id: existing.id },
          data: {
            amountCents: adjustment.amountCents ?? existing.amountCents,
            specialTicketAmountCents: adjustment.specialTicketAmountCents ?? existing.specialTicketAmountCents,
            regularPaymentMethod: hasAmountChange ? adjustment.regularPaymentMethod : existing.regularPaymentMethod,
            regularWechatAmountCents: hasAmountChange ? adjustment.regularWechatAmountCents : existing.regularWechatAmountCents,
            regularDistributionAmountCents: hasAmountChange ? adjustment.regularDistributionAmountCents : existing.regularDistributionAmountCents,
            regularAlipayAmountCents: hasAmountChange ? adjustment.regularAlipayAmountCents : existing.regularAlipayAmountCents,
            note: adjustment.note,
            status: "ACTIVE",
            ...purchaseOwnerData(currentCustomer),
            version: { increment: 1 },
          },
        });
        if (purchase.specialTicketAmountCents <= 0n) {
          await tx.specialTicketPayoutResolution.deleteMany({ where: { purchaseId: purchase.id } });
        }
      } else {
        purchase = await tx.purchase.create({
          data: {
            clientId: adjustment.clientId ?? `approval-${adjustment.id}`,
            businessDate: adjustment.businessDate,
            sessionKey: adjustment.sessionKey,
            variantKey: adjustment.variantKey,
            amountCents: adjustment.amountCents ?? 0n,
            specialTicketAmountCents: adjustment.specialTicketAmountCents ?? 0n,
            regularPaymentMethod: adjustment.regularPaymentMethod,
            regularWechatAmountCents: adjustment.regularWechatAmountCents,
            regularDistributionAmountCents: adjustment.regularDistributionAmountCents,
            regularAlipayAmountCents: adjustment.regularAlipayAmountCents,
            note: adjustment.note,
            customerId: adjustment.customerId,
            salespersonId: adjustment.salespersonId,
            groupId: adjustment.groupId,
          },
        });
      }

      const reviewedUpdate = await tx.purchaseAdjustmentRequest.updateMany({
        where: { id: adjustment.id, status: "PENDING" },
        data: { status: "APPROVED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
      });
      if (!reviewedUpdate.count) throw new Error("该申请已经处理");
      const reviewed = await tx.purchaseAdjustmentRequest.findUniqueOrThrow({ where: { id: adjustment.id } });
      for (const salespersonId of affectedSalespersonIds) {
        await markDailyCloseChangedAfterLock(tx, salespersonId, adjustment.businessDate);
      }
      return { purchase, reviewed, previousSalespersonId: existing?.salespersonId ?? null, rejectedReason: null };
    });

    if (applied.rejectedReason) {
      await audit(request, user.id, applied.rejectedReason === "TRANSFERRED_CUSTOMER" ? "AUTO_REJECT_TRANSFERRED" : "AUTO_REJECT_STALE", "PurchaseAdjustmentRequest", applied.reviewed.id, adjustment, applied.reviewed);
      if (applied.rejectedReason === "TRANSFERRED_CUSTOMER") return fail("客户已经转移给其他销售，该申请已自动失效", 409);
      const message = applied.rejectedReason === "VOIDED_PURCHASE"
        ? "原入金已经作废，该修改申请已自动失效"
        : applied.rejectedReason === "VERSION_CHANGED"
          ? "原入金已经发生其他修改，该申请已自动失效"
          : "原入金记录不存在，该申请已自动失效";
      return fail(message, 409);
    }

    await audit(request, user.id, "APPROVE", "PurchaseAdjustmentRequest", applied.reviewed.id, jsonSafe(adjustment), applied.reviewed);
    await audit(request, user.id, adjustment.action === "VOID" ? "VOID" : adjustment.action, "Purchase", applied.purchase!.id, adjustment.before, applied.purchase);
    return ok(applied.reviewed);
  });
}
