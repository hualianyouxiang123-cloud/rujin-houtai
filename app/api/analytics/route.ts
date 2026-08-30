import type { NextRequest } from "next/server";
import { withAuth, ok } from "@/lib/api";
import { buildDailyTrends } from "@/lib/analytics";
import { buildAnalyticsPurchaseWhere } from "@/lib/analytics-query";
import { addDays, businessDate, todayKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const url = new URL(request.url);
    const end = businessDate(url.searchParams.get("end") ?? todayKey());
    const allHistory = url.searchParams.get("history") === "all";
    const days = Math.min(Math.max(Number(url.searchParams.get("days") ?? 30), 7), 180);
    const activeDays = Math.min(Math.max(Number(url.searchParams.get("activeDays") ?? 30), 1), 180);
    const requestedSalesperson = url.searchParams.get("salespersonId") ?? undefined;
    let salespersonId = user.role === "SALESPERSON" ? user.id : requestedSalesperson;
    const groupId = url.searchParams.get("groupId") ?? undefined;
    const customerId = url.searchParams.get("customerId") ?? undefined;
    if (user.role === "SALESPERSON" && customerId) {
      const ownedCustomer = await prisma.customer.findFirst({
        where: { id: customerId, salespersonId: user.id, deletedAt: null },
        select: { id: true },
      });
      if (!ownedCustomer) return ok([]);
      salespersonId = undefined;
    }
    const firstPlan = allHistory
      ? await prisma.dailyPlan.findFirst({
        where: { businessDate: { lte: end } },
        orderBy: [{ businessDate: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
        select: { businessDate: true },
      })
      : null;
    const start = firstPlan?.businessDate ?? addDays(end, -(days - 1));
    const fetchStart = addDays(start, -(activeDays - 1));
    const purchases = await prisma.purchase.findMany({
      where: buildAnalyticsPurchaseWhere({ fetchStart, end, salespersonId, groupId, customerId }),
      select: { businessDate: true, customerId: true, sessionKey: true, variantKey: true, amountCents: true, specialTicketAmountCents: true, status: true },
    });
    const plans = await prisma.dailyPlan.findMany({
      where: { businessDate: { gte: start, lte: end } },
      select: { businessDate: true, sessionKey: true, sessionName: true, variantKey: true, variantName: true, sortOrder: true, title: true, result: true },
    });
    return ok(buildDailyTrends(purchases, plans, start, end, activeDays));
  });
}
