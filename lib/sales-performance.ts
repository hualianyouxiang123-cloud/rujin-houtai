import { addDays } from "./dates";

type AmountRow = {
  salespersonId: string;
  businessDate: Date;
  amountCents: bigint | number | string | null;
};

type ResetRow = {
  salespersonId: string;
  resetDate: Date;
  createdAt?: Date | null;
};

function cents(value: AmountRow["amountCents"]) {
  return BigInt(value ?? 0);
}

export function latestResetMap(resets: ResetRow[]) {
  const map = new Map<string, ResetRow>();
  for (const reset of resets) {
    const current = map.get(reset.salespersonId);
    if (!current) {
      map.set(reset.salespersonId, reset);
      continue;
    }
    if (reset.resetDate > current.resetDate) {
      map.set(reset.salespersonId, reset);
      continue;
    }
    if (reset.resetDate.getTime() === current.resetDate.getTime() && (reset.createdAt?.getTime() ?? 0) > (current.createdAt?.getTime() ?? 0)) {
      map.set(reset.salespersonId, reset);
    }
  }
  return map;
}

export function commissionPeriodStart(reset: ResetRow | undefined, monthStart: Date) {
  return reset ? addDays(reset.resetDate, 1) : monthStart;
}

export function buildCommissionBaseMap({
  purchases,
  adjustments,
  resets,
  currentMonthStart,
}: {
  purchases: AmountRow[];
  adjustments: AmountRow[];
  resets: ResetRow[];
  currentMonthStart: Date;
}) {
  const resetMap = latestResetMap(resets);
  const map = new Map<string, bigint>();
  for (const row of [...purchases, ...adjustments]) {
    const periodStart = commissionPeriodStart(resetMap.get(row.salespersonId), currentMonthStart);
    if (row.businessDate < periodStart) continue;
    map.set(row.salespersonId, (map.get(row.salespersonId) ?? 0n) + cents(row.amountCents));
  }
  return map;
}
