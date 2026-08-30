import { describe, expect, it } from "vitest";
import { distinctFollowerCount, followWindowCounts, noFollowCustomerIdsBySegment, noFollowSegment, orderDayCountsByCustomer } from "../lib/follow-metrics";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe("follow metrics", () => {
  it("counts distinct customers in rolling windows", () => {
    const purchases = [
      { customerId: "a", businessDate: date("2026-07-01"), status: "ACTIVE" as const },
      { customerId: "a", businessDate: date("2026-07-02"), status: "ACTIVE" as const },
      { customerId: "b", businessDate: date("2026-07-02"), status: "ACTIVE" as const },
      { customerId: "c", businessDate: date("2026-06-20"), status: "ACTIVE" as const },
      { customerId: "void", businessDate: date("2026-07-02"), status: "VOIDED" as const },
    ];

    expect(distinctFollowerCount(purchases, date("2026-07-02"), 3)).toBe(2);
    expect(followWindowCounts(purchases, date("2026-07-02"))).toEqual({
      last3Days: 2,
      last7Days: 2,
      last30Days: 3,
    });
  });

  it("counts one order person-time per customer and business date", () => {
    const purchases = [
      { customerId: "a", businessDate: date("2026-08-01"), status: "ACTIVE" as const },
      { customerId: "a", businessDate: date("2026-08-01"), status: "ACTIVE" as const },
      { customerId: "a", businessDate: date("2026-08-02"), status: "ACTIVE" as const },
      { customerId: "b", businessDate: date("2026-08-01"), status: "ACTIVE" as const },
      { customerId: "b", businessDate: date("2026-08-02"), status: "VOIDED" as const },
      { customerId: "outside", businessDate: date("2026-07-31"), status: "ACTIVE" as const },
    ];

    expect(orderDayCountsByCustomer(purchases, date("2026-08-01"), date("2026-08-31"))).toEqual(new Map([
      ["a", 2],
      ["b", 1],
    ]));
  });

  it("segments no-follow customers without overlap", () => {
    const purchases = [
      { customerId: "three", businessDate: date("2026-07-02"), status: "ACTIVE" as const },
      { customerId: "seven", businessDate: date("2026-06-28"), status: "ACTIVE" as const },
      { customerId: "lost", businessDate: date("2026-06-27"), status: "ACTIVE" as const },
      { customerId: "too-recent", businessDate: date("2026-07-03"), status: "ACTIVE" as const },
      { customerId: "followed-today", businessDate: date("2026-07-05"), status: "ACTIVE" as const },
      { customerId: "inactive", businessDate: date("2026-07-01"), status: "ACTIVE" as const },
    ];

    expect(noFollowSegment(date("2026-07-02"), date("2026-07-05"))).toBe("no_follow_3d");
    expect(noFollowSegment(date("2026-06-28"), date("2026-07-05"))).toBe("no_follow_7d");
    expect(noFollowSegment(date("2026-06-27"), date("2026-07-05"))).toBe("lost_warning");
    expect(noFollowSegment(date("2026-07-03"), date("2026-07-05"))).toBeNull();

    expect(noFollowCustomerIdsBySegment(purchases, date("2026-07-05"), ["three", "seven", "lost", "too-recent", "followed-today"])).toEqual({
      no_follow_3d: [{ customerId: "three", lastFollowDate: "2026-07-02" }],
      no_follow_7d: [{ customerId: "seven", lastFollowDate: "2026-06-28" }],
      lost_warning: [{ customerId: "lost", lastFollowDate: "2026-06-27" }],
    });
  });
});
