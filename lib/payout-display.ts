export type PayoutAmountRow = {
  expectedCents: string;
  paidCents: string;
  differenceCents: string;
  payoutStatus: string;
};

export function isActionablePayoutRow(row: PayoutAmountRow) {
  return (row.payoutStatus === "PENDING" || row.payoutStatus === "NEEDS_SUPPLEMENT")
    && BigInt(row.differenceCents) > 0n;
}

export function summarizePayoutRows<T extends PayoutAmountRow>(rows: T[]) {
  const payableRows = rows.filter(isActionablePayoutRow);
  const expected = rows.reduce((sum, row) => sum + BigInt(row.expectedCents), 0n);
  const paid = rows.reduce((sum, row) => sum + BigInt(row.paidCents), 0n);
  const remaining = payableRows.reduce((sum, row) => sum + BigInt(row.differenceCents), 0n);
  const overpaid = rows.reduce((sum, row) => {
    const difference = BigInt(row.differenceCents);
    return difference < 0n ? sum - difference : sum;
  }, 0n);
  const isPaid = payableRows.length === 0
    && overpaid === 0n
    && rows.every((row) => BigInt(row.expectedCents) > 0n && BigInt(row.differenceCents) === 0n);

  return { payableRows, expected, paid, remaining, overpaid, isPaid };
}
