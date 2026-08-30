import { describe, expect, it } from "vitest";
import { summarizePendingPayoutCandidates, summarizePendingPayoutCandidatesBySalesperson } from "../lib/payouts";

describe("pending payout summary", () => {
  it("counts full and partial pending payouts using only regular purchase amounts", () => {
    const summary = summarizePendingPayoutCandidates([
      {
        amountCents: 10000n,
        specialTicketAmountCents: 0n,
        odds: "1.85",
        paidCents: 0n,
      },
      {
        amountCents: 15000n,
        specialTicketAmountCents: 5000n,
        odds: "2.005",
        paidCents: 5000n,
      },
    ]);

    expect(summary).toEqual({
      pendingPayoutCount: 2,
      pendingPayoutAmountCents: 33550n,
    });
  });

  it("ignores special-ticket-only, fully paid, and overpaid rows", () => {
    const summary = summarizePendingPayoutCandidates([
      {
        amountCents: 5000n,
        specialTicketAmountCents: 5000n,
        odds: "2.00",
        paidCents: 0n,
      },
      { amountCents: 10000n, specialTicketAmountCents: 0n, odds: "1.80", paidCents: 18000n },
      { amountCents: 10000n, specialTicketAmountCents: 0n, odds: "1.80", paidCents: 20000n },
    ]);

    expect(summary).toEqual({ pendingPayoutCount: 0, pendingPayoutAmountCents: 0n });
  });

  it("keeps the production half-up rounding rule", () => {
    const summary = summarizePendingPayoutCandidates([
      { amountCents: 1n, specialTicketAmountCents: 0n, odds: "1.5", paidCents: 0n },
    ]);

    expect(summary).toEqual({ pendingPayoutCount: 1, pendingPayoutAmountCents: 2n });
  });

  it("groups pending payout counts and amounts by salesperson", () => {
    const summary = summarizePendingPayoutCandidatesBySalesperson([
      { amountCents: 10000n, specialTicketAmountCents: 0n, odds: "1.80", paidCents: 0n, salespersonId: "sales-1", salespersonName: "销售甲" },
      { amountCents: 5000n, specialTicketAmountCents: 0n, odds: "2.00", paidCents: 2000n, salespersonId: "sales-2", salespersonName: "销售乙" },
      { amountCents: 10000n, specialTicketAmountCents: 0n, odds: "1.50", paidCents: 15000n, salespersonId: "sales-1", salespersonName: "销售甲" },
      { amountCents: 2000n, specialTicketAmountCents: 0n, odds: "2.00", paidCents: 0n, salespersonId: "sales-1", salespersonName: "销售甲" },
    ]);

    expect(summary).toEqual([
      { salespersonId: "sales-1", salespersonName: "销售甲", pendingPayoutCount: 2, pendingPayoutAmountCents: 22000n },
      { salespersonId: "sales-2", salespersonName: "销售乙", pendingPayoutCount: 1, pendingPayoutAmountCents: 8000n },
    ]);
  });
});
