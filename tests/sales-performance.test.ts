import { describe, expect, it } from "vitest";
import { businessDate } from "../lib/dates";
import { buildCommissionBaseMap } from "../lib/sales-performance";

describe("buildCommissionBaseMap", () => {
  it("adds retained performance adjustments to the monthly commission base", () => {
    const map = buildCommissionBaseMap({
      currentMonthStart: businessDate("2026-07-01"),
      resets: [],
      purchases: [
        { salespersonId: "sales-a", businessDate: businessDate("2026-07-18"), amountCents: 50000n },
      ],
      adjustments: [
        { salespersonId: "sales-a", businessDate: businessDate("2026-07-18"), amountCents: 20000n },
      ],
    });

    expect(map.get("sales-a")).toBe(70000n);
  });

  it("excludes purchases and adjustments on or before the latest reset date", () => {
    const map = buildCommissionBaseMap({
      currentMonthStart: businessDate("2026-07-01"),
      resets: [
        { salespersonId: "sales-a", resetDate: businessDate("2026-07-10"), createdAt: new Date("2026-07-10T12:00:00.000Z") },
      ],
      purchases: [
        { salespersonId: "sales-a", businessDate: businessDate("2026-07-10"), amountCents: 50000n },
        { salespersonId: "sales-a", businessDate: businessDate("2026-07-11"), amountCents: 10000n },
      ],
      adjustments: [
        { salespersonId: "sales-a", businessDate: businessDate("2026-07-10"), amountCents: 20000n },
        { salespersonId: "sales-a", businessDate: businessDate("2026-07-11"), amountCents: 30000n },
      ],
    });

    expect(map.get("sales-a")).toBe(40000n);
  });
});
