import Decimal from "decimal.js";

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });

export function yuanToCents(value: string | number): bigint {
  const decimal = new Decimal(value);
  if (!decimal.isFinite() || decimal.lte(0)) throw new Error("金额必须大于0");
  return BigInt(decimal.mul(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));
}

export function centsToYuan(value: bigint | number | string): string {
  return new Decimal(value.toString()).div(100).toFixed(2);
}

export function calculatePayoutCents(amountCents: bigint | string | number, odds: string | number): bigint {
  const decimalOdds = new Decimal(odds);
  if (!decimalOdds.isFinite() || decimalOdds.lte(0) || decimalOdds.dp() > 4) {
    throw new Error("赔率必须大于0且最多四位小数");
  }
  return BigInt(
    new Decimal(amountCents.toString()).mul(decimalOdds).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
  );
}

export function calculateSalesCommissionCents(amountCents: bigint | string | number) {
  return BigInt(
    new Decimal(amountCents.toString()).mul(0.005).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
  );
}
