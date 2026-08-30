import type { NextRequest } from "next/server";
import { withAuth, ok, fail } from "@/lib/api";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { noFollowSegment } from "@/lib/follow-metrics";
import { prisma } from "@/lib/prisma";

const metricTypes = [
  "follow_3d",
  "follow_7d",
  "follow_30d",
  "never_followed",
  "no_follow_3d",
  "no_follow_7d",
  "lost_warning",
] as const;

type MetricType = (typeof metricTypes)[number];

function isMetricType(value: string): value is MetricType {
  return metricTypes.includes(value as MetricType);
}

function regularAmountCents(amountCents: bigint | null | undefined, specialTicketAmountCents: bigint | null | undefined) {
  const regular = (amountCents ?? 0n) - (specialTicketAmountCents ?? 0n);
  return regular > 0n ? regular : 0n;
}

function daysForType(type: MetricType) {
  if (type === "follow_3d") return 3;
  if (type === "follow_7d") return 7;
  if (type === "follow_30d") return 30;
  return 0;
}

function groupSort<T extends { count: number; salespersonName: string; groupName: string }>(items: T[]) {
  return items.sort((a, b) => b.count - a.count || a.salespersonName.localeCompare(b.salespersonName, "zh-CN") || a.groupName.localeCompare(b.groupName, "zh-CN"));
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const url = new URL(request.url);
    const typeParam = url.searchParams.get("type") ?? "no_follow_3d";
    if (!isMetricType(typeParam)) return fail("无效的跟单统计类型");

    const mode = url.searchParams.get("mode") ?? "groups";
    const groupId = url.searchParams.get("groupId") ?? "";
    if (mode === "customers" && !groupId) return fail("缺少客户群");

    const today = businessDate(todayKey());
    const salespersonId = user.role === "SALESPERSON" ? user.id : undefined;
    const currentCustomerWhere = {
      status: "ACTIVE" as const,
      deletedAt: null,
      ...(salespersonId ? { salespersonId } : {}),
      ...(mode === "customers" ? { groupId } : {}),
      group: { is: { status: "ACTIVE" as const, deletedAt: null } },
    };

    if (mode === "customers") {
      const allowedGroup = await prisma.salesGroup.findFirst({
        where: { id: groupId, status: "ACTIVE", deletedAt: null, ...(salespersonId ? { salespersonId } : {}) },
        select: { id: true },
      });
      if (!allowedGroup) return fail("客户群不存在或无权限", 404);
    }

    const activeCustomers = await prisma.customer.findMany({
      where: currentCustomerWhere,
      select: {
        id: true,
        name: true,
        remarkName: true,
        salesperson: { select: { id: true, displayName: true } },
        group: { select: { id: true, name: true } },
      },
    });
    if (!activeCustomers.length) {
      return ok({ businessDate: dateKey(today), type: typeParam, count: 0, groups: [], customers: [] });
    }

    const activeCustomerIds = activeCustomers.map((customer) => customer.id);
    const activeCustomerIdSet = new Set(activeCustomerIds);
    const selectedCustomerIds = new Set<string>();
    const lastFollowByCustomer = new Map<string, Date>();

    if (typeParam.startsWith("follow_")) {
      const days = daysForType(typeParam);
      const start = addDays(today, -(days - 1));
      const followers = await prisma.purchase.groupBy({
        by: ["customerId"],
        where: {
          customerId: { in: activeCustomerIds },
          businessDate: { gte: start, lte: today },
          status: "ACTIVE",
        },
        _max: { businessDate: true },
      });
      for (const row of followers) {
        if (!activeCustomerIdSet.has(row.customerId) || !row._max.businessDate) continue;
        selectedCustomerIds.add(row.customerId);
        lastFollowByCustomer.set(row.customerId, row._max.businessDate);
      }
    } else {
      const latestFollowers = await prisma.purchase.groupBy({
        by: ["customerId"],
        where: {
          customerId: { in: activeCustomerIds },
          businessDate: { lte: today },
          status: "ACTIVE",
        },
        _max: { businessDate: true },
      });
      for (const row of latestFollowers) {
        if (row._max.businessDate) lastFollowByCustomer.set(row.customerId, row._max.businessDate);
      }
      for (const customer of activeCustomers) {
        const lastFollowDate = lastFollowByCustomer.get(customer.id);
        if (typeParam === "never_followed") {
          if (!lastFollowDate) selectedCustomerIds.add(customer.id);
          continue;
        }
        if (!lastFollowDate) continue;
        if (noFollowSegment(lastFollowDate, today) === typeParam) selectedCustomerIds.add(customer.id);
      }
    }

    const selectedCustomers = activeCustomers.filter((customer) => selectedCustomerIds.has(customer.id));

    if (mode !== "customers") {
      const groupMap = new Map<string, { groupId: string; groupName: string; salespersonId: string; salespersonName: string; count: number }>();
      for (const customer of selectedCustomers) {
        const entry = groupMap.get(customer.group.id) ?? {
          groupId: customer.group.id,
          groupName: customer.group.name,
          salespersonId: customer.salesperson.id,
          salespersonName: customer.salesperson.displayName,
          count: 0,
        };
        entry.count += 1;
        groupMap.set(customer.group.id, entry);
      }
      const groups = groupSort([...groupMap.values()]);
      return ok({ businessDate: dateKey(today), type: typeParam, count: selectedCustomers.length, groups, customers: [] });
    }

    if (!selectedCustomers.length) {
      return ok({ businessDate: dateKey(today), type: typeParam, count: 0, groups: [], customers: [] });
    }

    const latestDates = [...new Set(selectedCustomers
      .map((customer) => lastFollowByCustomer.get(customer.id))
      .filter((value): value is Date => Boolean(value))
      .map((value) => dateKey(value)))];

    const latestDayPurchases = latestDates.length ? await prisma.purchase.findMany({
      where: {
        customerId: { in: selectedCustomers.map((customer) => customer.id) },
        status: "ACTIVE",
        businessDate: { in: latestDates.map((key) => businessDate(key)) },
      },
      select: { customerId: true, businessDate: true, amountCents: true, specialTicketAmountCents: true },
    }) : [];

    const amountByCustomer = new Map<string, { amountCents: bigint; specialTicketAmountCents: bigint }>();
    for (const purchase of latestDayPurchases) {
      const lastFollowDate = lastFollowByCustomer.get(purchase.customerId);
      if (!lastFollowDate || dateKey(purchase.businessDate) !== dateKey(lastFollowDate)) continue;
      const current = amountByCustomer.get(purchase.customerId) ?? { amountCents: 0n, specialTicketAmountCents: 0n };
      current.amountCents += purchase.amountCents;
      current.specialTicketAmountCents += purchase.specialTicketAmountCents ?? 0n;
      amountByCustomer.set(purchase.customerId, current);
    }

    const customers = selectedCustomers
      .map((customer) => {
        const amounts = amountByCustomer.get(customer.id);
        const lastFollowDate = lastFollowByCustomer.get(customer.id);
        return {
          customerId: customer.id,
          customerName: customer.remarkName || customer.name,
          rawCustomerName: customer.name,
          salespersonId: customer.salesperson.id,
          salespersonName: customer.salesperson.displayName,
          groupId: customer.group.id,
          groupName: customer.group.name,
          lastFollowDate: lastFollowDate ? dateKey(lastFollowDate) : "",
          lastAmountCents: amounts?.amountCents ?? 0n,
          lastRegularAmountCents: regularAmountCents(amounts?.amountCents, amounts?.specialTicketAmountCents),
          lastSpecialTicketAmountCents: amounts?.specialTicketAmountCents ?? 0n,
        };
      })
      .sort((a, b) => {
        if (a.lastFollowDate !== b.lastFollowDate) return a.lastFollowDate.localeCompare(b.lastFollowDate);
        return a.customerName.localeCompare(b.customerName, "zh-CN");
      });

    return ok({ businessDate: dateKey(today), type: typeParam, count: customers.length, groups: [], customers });
  });
}
