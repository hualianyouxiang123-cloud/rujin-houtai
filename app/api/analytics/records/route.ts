import type { NextRequest } from "next/server";
import { withAuth, fail, ok } from "@/lib/api";
import { buildDailyTrends } from "@/lib/analytics";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { prisma } from "@/lib/prisma";

type PurchaseRow = {
  businessDate: Date;
  customerId: string;
  amountCents: bigint;
  status: "ACTIVE";
  salespersonId: string;
  groupId: string;
};

function summarize(date: Date, purchases: PurchaseRow[]) {
  const [trend] = buildDailyTrends(purchases, [], date, date);
  return {
    followerCount: trend?.followerCount ?? 0,
    activeCustomerCount: trend?.activeCustomerCount ?? 0,
    followRate: trend?.followRate ?? 0,
    amountCents: trend?.amountCents ?? "0",
  };
}

function hasActivity(row: ReturnType<typeof summarize>) {
  return row.activeCustomerCount > 0 || BigInt(row.amountCents) > 0n;
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const url = new URL(request.url);
    const dateParam = url.searchParams.get("date") ?? todayKey();
    const level = url.searchParams.get("level") ?? (user.role === "SALESPERSON" ? "groups" : "sales");
    if (level !== "sales" && level !== "groups") return fail("明细层级无效");
    if (user.role === "SALESPERSON" && level !== "groups") return fail("销售只能查看客户群明细", 403);

    const date = businessDate(dateParam);
    const fetchStart = addDays(date, -29);
    const requestedSalespersonId = url.searchParams.get("salespersonId") ?? undefined;
    const salespersonId = user.role === "SALESPERSON" ? user.id : requestedSalespersonId;

    const purchases = await prisma.purchase.findMany({
      where: {
        businessDate: { gte: fetchStart, lte: date },
        status: "ACTIVE",
        ...(salespersonId ? { salespersonId } : {}),
      },
      select: { businessDate: true, customerId: true, amountCents: true, status: true, salespersonId: true, groupId: true },
    }) as PurchaseRow[];
    const purchasesBySalesperson = new Map<string, PurchaseRow[]>();
    const purchasesByGroup = new Map<string, PurchaseRow[]>();
    for (const purchase of purchases) {
      const salesRows = purchasesBySalesperson.get(purchase.salespersonId);
      if (salesRows) salesRows.push(purchase);
      else purchasesBySalesperson.set(purchase.salespersonId, [purchase]);

      const groupRows = purchasesByGroup.get(purchase.groupId);
      if (groupRows) groupRows.push(purchase);
      else purchasesByGroup.set(purchase.groupId, [purchase]);
    }

    if (level === "sales") {
      const salespeople = await prisma.user.findMany({
        where: { role: "SALESPERSON", active: true },
        select: { id: true, displayName: true },
        orderBy: { displayName: "asc" },
      });
      const rows = salespeople
        .map((salesperson) => ({
          id: salesperson.id,
          name: salesperson.displayName,
          date: dateKey(date),
          ...summarize(date, purchasesBySalesperson.get(salesperson.id) ?? []),
        }))
        .filter(hasActivity)
        .sort((a, b) => Number(BigInt(b.amountCents) - BigInt(a.amountCents)) || b.followerCount - a.followerCount || a.name.localeCompare(b.name, "zh-CN"));
      return ok(rows);
    }

    const groups = await prisma.salesGroup.findMany({
      where: { status: "ACTIVE", ...(salespersonId ? { salespersonId } : {}) },
      select: { id: true, name: true, salespersonId: true, salesperson: { select: { displayName: true } } },
      orderBy: [{ salesperson: { displayName: "asc" } }, { name: "asc" }],
    });
    const rows = groups
      .map((group) => ({
        id: group.id,
        name: group.name,
        salespersonId: group.salespersonId,
        salespersonName: group.salesperson.displayName,
        date: dateKey(date),
        ...summarize(date, purchasesByGroup.get(group.id) ?? []),
      }))
      .filter(hasActivity)
      .sort((a, b) => Number(BigInt(b.amountCents) - BigInt(a.amountCents)) || b.followerCount - a.followerCount || a.name.localeCompare(b.name, "zh-CN"));
    return ok(rows);
  });
}
