import { addDays, businessDate, dateKey } from "./dates";

export const THOUSAND_CUSTOMER_THRESHOLD_CENTS = 100000n;

export type ThousandCustomerPurchase = {
  customerId: string;
  businessDate: Date | string;
  amountCents: bigint | number | string;
  status?: string | null;
};

function cents(value: bigint | number | string) {
  return BigInt(value);
}

function previousDateKey(key: string, days: number) {
  return dateKey(addDays(businessDate(key), -days));
}

export function buildThousandCustomerSet(
  purchases: ThousandCustomerPurchase[],
  thresholdCents = THOUSAND_CUSTOMER_THRESHOLD_CENTS,
) {
  const byCustomer = new Map<string, Map<string, bigint>>();
  for (const purchase of purchases) {
    if (purchase.status && purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    const dates = byCustomer.get(purchase.customerId) ?? new Map<string, bigint>();
    dates.set(key, (dates.get(key) ?? 0n) + cents(purchase.amountCents));
    byCustomer.set(purchase.customerId, dates);
  }

  const thousandCustomers = new Set<string>();
  for (const [customerId, dailyAmounts] of byCustomer) {
    const days = [...dailyAmounts.keys()].sort();
    let sum = 0n;
    let left = 0;
    for (let right = 0; right < days.length; right += 1) {
      const rightKey = days[right];
      sum += dailyAmounts.get(rightKey) ?? 0n;
      const startKey = previousDateKey(rightKey, 6);
      while (left <= right && days[left] < startKey) {
        sum -= dailyAmounts.get(days[left]) ?? 0n;
        left += 1;
      }
      if (sum >= thresholdCents) {
        thousandCustomers.add(customerId);
        break;
      }
    }
  }

  return thousandCustomers;
}

export function hasPurchaseWithinDays(purchases: ThousandCustomerPurchase[], endKey: string, days: number) {
  const startKey = previousDateKey(endKey, days - 1);
  return purchases.some((purchase) => {
    if (purchase.status && purchase.status !== "ACTIVE") return false;
    const key = dateKey(purchase.businessDate);
    return key >= startKey && key <= endKey && cents(purchase.amountCents) > 0n;
  });
}

export function previousPositiveDailyAverageCents(
  purchases: ThousandCustomerPurchase[],
  endKey: string,
  days: number,
) {
  const startKey = previousDateKey(endKey, days);
  const dailyAmounts = new Map<string, bigint>();
  for (const purchase of purchases) {
    if (purchase.status && purchase.status !== "ACTIVE") continue;
    const key = dateKey(purchase.businessDate);
    if (key < startKey || key >= endKey) continue;
    dailyAmounts.set(key, (dailyAmounts.get(key) ?? 0n) + cents(purchase.amountCents));
  }
  const positive = [...dailyAmounts.values()].filter((amount) => amount > 0n);
  if (!positive.length) return 0n;
  return positive.reduce((sum, amount) => sum + amount, 0n) / BigInt(positive.length);
}
