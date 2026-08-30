import { describe, expect, it } from "vitest";
import { isActionablePayoutRow, summarizePayoutRows } from "../lib/payout-display";

describe("payout display summary", () => {
  it("keeps each plan actionable independently and reduces the remaining total", () => {
    const before = [
      { expectedCents: "52200", paidCents: "0", differenceCents: "52200", payoutStatus: "PENDING" },
      { expectedCents: "38400", paidCents: "0", differenceCents: "38400", payoutStatus: "PENDING" },
    ];
    const afterFirstPlan = [
      { expectedCents: "52200", paidCents: "52200", differenceCents: "0", payoutStatus: "PAID" },
      before[1],
    ];

    expect(before.map(isActionablePayoutRow)).toEqual([true, true]);
    expect(summarizePayoutRows(before).remaining).toBe(90600n);
    expect(afterFirstPlan.map(isActionablePayoutRow)).toEqual([false, true]);
    expect(summarizePayoutRows(afterFirstPlan).remaining).toBe(38400n);
    expect(summarizePayoutRows(afterFirstPlan).paid).toBe(52200n);
  });

  it("preserves supplement and overpaid states in the customer total", () => {
    const summary = summarizePayoutRows([
      { expectedCents: "20000", paidCents: "15000", differenceCents: "5000", payoutStatus: "NEEDS_SUPPLEMENT" },
      { expectedCents: "10000", paidCents: "12000", differenceCents: "-2000", payoutStatus: "OVERPAID" },
    ]);

    expect(summary.remaining).toBe(5000n);
    expect(summary.overpaid).toBe(2000n);
    expect(summary.isPaid).toBe(false);
  });
});
