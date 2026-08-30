import { addDays, dateKey } from "./dates";

export type FollowMetricPurchase = {
  customerId: string;
  businessDate: Date | string;
  status: "ACTIVE" | "VOIDED";
};

export function distinctFollowerCount(
  purchases: FollowMetricPurchase[],
  end: Date,
  days: number,
) {
  const endKey = dateKey(end);
  const startKey = dateKey(addDays(end, -(Math.max(1, days) - 1)));
  const customers = new Set<string>();
  for (const purchase of purchases) {
    if (purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    if (key >= startKey && key <= endKey) customers.add(purchase.customerId);
  }
  return customers.size;
}

export function followWindowCounts(purchases: FollowMetricPurchase[], end: Date) {
  return {
    last3Days: distinctFollowerCount(purchases, end, 3),
    last7Days: distinctFollowerCount(purchases, end, 7),
    last30Days: distinctFollowerCount(purchases, end, 30),
  };
}

export function orderDayCountsByCustomer(
  purchases: FollowMetricPurchase[],
  start: Date,
  end: Date,
) {
  const startKey = dateKey(start);
  const endKey = dateKey(end);
  const orderDays = new Map<string, Set<string>>();

  for (const purchase of purchases) {
    if (purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    if (key < startKey || key > endKey) continue;
    const customerDays = orderDays.get(purchase.customerId);
    if (customerDays) customerDays.add(key);
    else orderDays.set(purchase.customerId, new Set([key]));
  }

  return new Map(Array.from(orderDays, ([customerId, days]) => [customerId, days.size]));
}

export type FollowSegment = "no_follow_3d" | "no_follow_7d" | "lost_warning";

export function noFollowSegment(lastFollowDate: Date | string, end: Date): FollowSegment | null {
  const lastKey = dateKey(lastFollowDate);
  const threeDaysAgo = dateKey(addDays(end, -3));
  const sixDaysAgo = dateKey(addDays(end, -6));
  const sevenDaysAgo = dateKey(addDays(end, -7));
  const lostThreshold = dateKey(addDays(end, -8));

  if (lastKey >= sixDaysAgo && lastKey <= threeDaysAgo) return "no_follow_3d";
  if (lastKey === sevenDaysAgo) return "no_follow_7d";
  if (lastKey <= lostThreshold) return "lost_warning";
  return null;
}

export function noFollowCustomerIdsBySegment(
  purchases: FollowMetricPurchase[],
  end: Date,
  activeCustomerIds: Iterable<string>,
) {
  const active = new Set(activeCustomerIds);
  const lastFollowByCustomer = new Map<string, string>();

  for (const purchase of purchases) {
    if (purchase.status !== "ACTIVE" || !active.has(purchase.customerId)) continue;
    const key = dateKey(purchase.businessDate);
    if (key > dateKey(end)) continue;
      const current = lastFollowByCustomer.get(purchase.customerId);
    if (!current || key > current) lastFollowByCustomer.set(purchase.customerId, key);
  }

  const result: Record<FollowSegment, Array<{ customerId: string; lastFollowDate: string }>> = {
    no_follow_3d: [],
    no_follow_7d: [],
    lost_warning: [],
  };
  for (const [customerId, lastFollowDate] of lastFollowByCustomer.entries()) {
    const segment = noFollowSegment(lastFollowDate, end);
    if (segment) result[segment].push({ customerId, lastFollowDate });
  }
  return result;
}

export function threeCompletedDaysNoFollowCustomerIds(
  purchases: FollowMetricPurchase[],
  end: Date,
  activeCustomerIds: Iterable<string>,
) {
  return noFollowCustomerIdsBySegment(purchases, end, activeCustomerIds).no_follow_3d;
}
