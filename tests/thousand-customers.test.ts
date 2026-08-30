import { describe, expect, it } from "vitest";
import { buildThousandCustomerSet, previousPositiveDailyAverageCents } from "../lib/thousand-customers";

describe("thousand customer detection", () => {
  it("marks a customer when any rolling seven-day active amount reaches 1000 yuan", () => {
    const customerIds = buildThousandCustomerSet([
      { customerId: "customer-a", businessDate: "2026-07-01", amountCents: 30000n, status: "ACTIVE" },
      { customerId: "customer-a", businessDate: "2026-07-03", amountCents: 30000n, status: "ACTIVE" },
      { customerId: "customer-a", businessDate: "2026-07-07", amountCents: 40000n, status: "ACTIVE" },
      { customerId: "customer-b", businessDate: "2026-07-01", amountCents: 90000n, status: "ACTIVE" },
    ]);

    expect(customerIds.has("customer-a")).toBe(true);
    expect(customerIds.has("customer-b")).toBe(false);
  });

  it("ignores voided purchases and natural-day windows older than seven days", () => {
    const customerIds = buildThousandCustomerSet([
      { customerId: "customer-a", businessDate: "2026-07-01", amountCents: 60000n, status: "ACTIVE" },
      { customerId: "customer-a", businessDate: "2026-07-08", amountCents: 40000n, status: "ACTIVE" },
      { customerId: "customer-b", businessDate: "2026-07-01", amountCents: 60000n, status: "ACTIVE" },
      { customerId: "customer-b", businessDate: "2026-07-06", amountCents: 40000n, status: "VOIDED" },
    ]);

    expect(customerIds.has("customer-a")).toBe(false);
    expect(customerIds.has("customer-b")).toBe(false);
  });

  it("averages only positive purchase days before the current date", () => {
    expect(previousPositiveDailyAverageCents([
      { customerId: "customer-a", businessDate: "2026-07-01", amountCents: 10000n, status: "ACTIVE" },
      { customerId: "customer-a", businessDate: "2026-07-03", amountCents: 30000n, status: "ACTIVE" },
      { customerId: "customer-a", businessDate: "2026-07-08", amountCents: 90000n, status: "ACTIVE" },
    ], "2026-07-08", 7)).toBe(20000n);
  });
});
