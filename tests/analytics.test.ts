import { describe, expect, it } from "vitest";
import { averageTrendFollowRate, buildDailyTrends, buildStreakImpact, currentStreakBucket, customerEffectiveFollowRate, customerFollowRate, type DailyTrend } from "../lib/analytics";
import { buildAnalyticsPurchaseWhere } from "../lib/analytics-query";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const trendPoint = (
  value: string,
  result: DailyTrend["result"],
  streak: number,
  followRate: number,
  amountCents: string,
): DailyTrend => ({
  date: value,
  followerCount: followRate > 0 ? 1 : 0,
  activeCustomerCount: 1,
  followRate,
  amountCents,
  averageCents: "0",
  baselineFollowRate: 0,
  baselineAmountCents: "0",
  followRateDropPercent: 0,
  amountDropPercent: 0,
  rateRisk: false,
  amountRisk: false,
  result,
  streak,
  risk: false,
});

describe("analytics", () => {
  it("uses rolling 30-day purchasers as the daily active pool", () => {
    const purchases = [
      { businessDate: date("2026-05-02"), customerId: "old", amountCents: 10000n, status: "ACTIVE" as const },
      { businessDate: date("2026-05-31"), customerId: "active", amountCents: 10000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "today", amountCents: 20000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "void", amountCents: 99900n, status: "VOIDED" as const },
    ];
    const [trend] = buildDailyTrends(purchases, [], date("2026-06-01"), date("2026-06-01"));
    expect(trend.activeCustomerCount).toBe(2);
    expect(trend.followerCount).toBe(1);
    expect(trend.followRate).toBe(50);
    expect(trend.amountCents).toBe("20000");
  });

  it("deduplicates same-day multi-session followers while summing amounts", () => {
    const purchases = [
      { businessDate: date("2026-06-01"), customerId: "a", amountCents: 10000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "a", amountCents: 20000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "b", amountCents: 5000n, status: "ACTIVE" as const },
    ];
    const [trend] = buildDailyTrends(purchases, [], date("2026-06-01"), date("2026-06-01"));

    expect(trend.followerCount).toBe(2);
    expect(trend.activeCustomerCount).toBe(2);
    expect(trend.followRate).toBe(100);
    expect(trend.amountCents).toBe("35000");
  });

  it("aggregates multiple plan sessions into one conservative daily result", () => {
    const purchases = [
      { businessDate: date("2026-06-01"), customerId: "a", amountCents: 10000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-02"), customerId: "a", amountCents: 10000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-03"), customerId: "a", amountCents: 10000n, status: "ACTIVE" as const },
    ];
    const plans = [
      { businessDate: date("2026-06-01"), sessionKey: "early", result: "HIT" as const },
      { businessDate: date("2026-06-01"), sessionKey: "late", result: "HIT" as const },
      { businessDate: date("2026-06-02"), sessionKey: "early", result: "HIT" as const },
      { businessDate: date("2026-06-02"), sessionKey: "late", result: "MISS" as const },
      { businessDate: date("2026-06-03"), sessionKey: "early", result: "MISS" as const },
      { businessDate: date("2026-06-03"), sessionKey: "late", result: "MISS" as const },
    ];
    const trends = buildDailyTrends(purchases, plans, date("2026-06-01"), date("2026-06-03"));

    expect(trends.map((trend) => trend.result)).toEqual(["HIT", "PENDING", "MISS"]);
    expect(trends.map((trend) => trend.streak)).toEqual([2, 1, 3]);
  });

  it("keeps one daily trend point while exposing multi-session result and amount details", () => {
    const purchases = [
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "early", amountCents: 10000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "late", amountCents: 25000n, specialTicketAmountCents: 5000n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "b", sessionKey: "late", amountCents: 8000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
    ];
    const plans = [
      { businessDate: date("2026-06-01"), sessionKey: "early", sessionName: "早场", sortOrder: 1, result: "HIT" as const },
      { businessDate: date("2026-06-01"), sessionKey: "late", sessionName: "晚场", sortOrder: 2, result: "MISS" as const },
    ];
    const [trend] = buildDailyTrends(purchases, plans, date("2026-06-01"), date("2026-06-01"));

    expect(trend.followerCount).toBe(2);
    expect(trend.amountCents).toBe("43000");
    expect(trend.regularAmountCents).toBe("38000");
    expect(trend.specialTicketAmountCents).toBe("5000");
    expect(trend.result).toBe("PENDING");
    expect(trend.resultLabel).toBe("红黑");
    expect(trend.planSessions?.map((session) => `${session.sessionName}:${session.result}`)).toEqual(["早场:HIT", "晚场:MISS"]);
    expect(trend.sessionAmounts).toEqual([
      { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "", amountCents: "10000", regularAmountCents: "10000", specialTicketAmountCents: "0" },
      { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "", amountCents: "33000", regularAmountCents: "28000", specialTicketAmountCents: "5000" },
    ]);
  });

  it("keeps same-session A and B plans separate without duplicating followers", () => {
    const purchases = [
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "early", variantKey: "A", amountCents: 10000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "early", variantKey: "B", amountCents: 20000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "b", sessionKey: "early", variantKey: "B", amountCents: 5000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
    ];
    const plans = [
      { businessDate: date("2026-06-01"), sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "保守", sortOrder: 1, result: "HIT" as const },
      { businessDate: date("2026-06-01"), sessionKey: "early", sessionName: "早场", variantKey: "B", variantName: "激进", sortOrder: 1, result: "MISS" as const },
    ];
    const [trend] = buildDailyTrends(purchases, plans, date("2026-06-01"), date("2026-06-01"));

    expect(trend.followerCount).toBe(2);
    expect(trend.amountCents).toBe("35000");
    expect(trend.resultLabel).toBe("红黑");
    expect(trend.planSessions?.map((plan) => `${plan.sessionName}:${plan.result}`)).toEqual([
      "早场 · A方案 · 保守:HIT",
      "早场 · B方案 · 激进:MISS",
    ]);
    expect(trend.sessionAmounts?.map((row) => `${row.sessionName}:${row.amountCents}`)).toEqual([
      "早场 · A方案 · 保守:10000",
      "早场 · B方案 · 激进:25000",
    ]);
    expect(currentStreakBucket([trend])).toBe("BLACK_1");
  });

  it("keeps early and late A/B combinations as four independent amount buckets", () => {
    const purchases = [
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "early", variantKey: "A", amountCents: 10000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "early", variantKey: "B", amountCents: 20000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "late", variantKey: "A", amountCents: 30000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
      { businessDate: date("2026-06-01"), customerId: "a", sessionKey: "late", variantKey: "B", amountCents: 40000n, specialTicketAmountCents: 0n, status: "ACTIVE" as const },
    ];
    const plans = [
      { businessDate: date("2026-06-01"), sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "保守", sortOrder: 1, title: "早场A", result: "HIT" as const },
      { businessDate: date("2026-06-01"), sessionKey: "early", sessionName: "早场", variantKey: "B", variantName: "激进", sortOrder: 1, title: "早场B", result: "MISS" as const },
      { businessDate: date("2026-06-01"), sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "保守", sortOrder: 2, title: "晚场A", result: "HIT" as const },
      { businessDate: date("2026-06-01"), sessionKey: "late", sessionName: "晚场", variantKey: "B", variantName: "激进", sortOrder: 2, title: "晚场B", result: "HIT" as const },
    ];
    const [trend] = buildDailyTrends(purchases, plans, date("2026-06-01"), date("2026-06-01"));

    expect(trend.followerCount).toBe(1);
    expect(trend.amountCents).toBe("100000");
    expect(trend.sessionAmounts?.map((row) => `${row.sessionName}:${row.amountCents}`)).toEqual([
      "早场 · A方案 · 保守 · 早场A:10000",
      "早场 · B方案 · 激进 · 早场B:20000",
      "晚场 · A方案 · 保守 · 晚场A:30000",
      "晚场 · B方案 · 激进 · 晚场B:40000",
    ]);
  });

  it("uses the latest settled session for streak labels when a day has mixed sessions", () => {
    const trends = buildDailyTrends([], [
      { businessDate: date("2026-06-01"), sessionKey: "early", sortOrder: 1, result: "HIT" as const },
      { businessDate: date("2026-06-01"), sessionKey: "late", sortOrder: 2, result: "MISS" as const },
      { businessDate: date("2026-06-02"), sessionKey: "early", sortOrder: 1, result: "MISS" as const },
      { businessDate: date("2026-06-02"), sessionKey: "late", sortOrder: 2, result: "PENDING" as const },
    ], date("2026-06-01"), date("2026-06-02"));

    expect(trends.map((trend) => trend.resultLabel)).toEqual(["红黑", "待"]);
    expect(trends.map((trend) => trend.streak)).toEqual([1, 2]);
    expect(currentStreakBucket(trends)).toBe("BLACK_2");
  });

  it("shows mixed session results in session order", () => {
    const [trend] = buildDailyTrends([], [
      { businessDate: date("2026-06-01"), sessionKey: "early", sortOrder: 1, result: "MISS" as const },
      { businessDate: date("2026-06-01"), sessionKey: "late", sortOrder: 2, result: "HIT" as const },
    ], date("2026-06-01"), date("2026-06-01"));

    expect(trend.resultLabel).toBe("黑红");
    expect(currentStreakBucket([trend])).toBe("RED_1");
  });

  it("counts every settled session in chronological streak order", () => {
    const trends = buildDailyTrends([], [
      { businessDate: date("2026-07-22"), sessionKey: "early", sortOrder: 1, result: "MISS" as const },
      { businessDate: date("2026-07-22"), sessionKey: "late", sortOrder: 2, result: "HIT" as const },
      { businessDate: date("2026-07-23"), sessionKey: "default", sortOrder: 1, result: "HIT" as const },
      { businessDate: date("2026-07-24"), sessionKey: "default", sortOrder: 1, result: "HIT" as const },
      { businessDate: date("2026-07-25"), sessionKey: "early", sortOrder: 1, result: "HIT" as const },
      { businessDate: date("2026-07-25"), sessionKey: "late", sortOrder: 2, result: "HIT" as const },
    ], date("2026-07-22"), date("2026-07-25"));

    expect(trends.map((trend) => trend.resultLabel)).toEqual(["黑红", "红", "红", "双红"]);
    expect(trends.map((trend) => trend.streak)).toEqual([1, 2, 3, 5]);
    expect(currentStreakBucket(trends)).toBe("RED_5");
  });

  it("calculates customer 7 and 30 day rates by natural day", () => {
    const purchases = ["2026-06-01", "2026-06-02", "2026-06-07"].map((businessDate) => ({
      businessDate: date(businessDate), customerId: "a", amountCents: 100n, status: "ACTIVE" as const,
    }));
    expect(customerFollowRate(purchases, date("2026-06-07"), 7)).toBe(42.86);
    expect(customerFollowRate(purchases, date("2026-06-07"), 30)).toBe(10);
  });

  it("uses customer active days for new-customer follow rates", () => {
    const purchases = [{ businessDate: date("2026-06-07"), customerId: "new", amountCents: 100n, status: "ACTIVE" as const }];
    expect(customerEffectiveFollowRate(purchases, date("2026-06-07"), 30, date("2026-06-07"))).toEqual({
      rate: 100,
      denominatorDays: 1,
    });
    expect(customerEffectiveFollowRate(purchases, date("2026-06-07"), 30, date("2026-06-01"))).toEqual({
      rate: 14.29,
      denominatorDays: 7,
    });
  });

  it("does not flag risk when current follow rate matches the 7-day percentage baseline", () => {
    const purchases = [
      { businessDate: date("2026-05-25"), customerId: "inactive", amountCents: 100n, status: "ACTIVE" as const },
      ...Array.from({ length: 8 }, (_, index) => ({
        businessDate: date(`2026-06-${String(index + 1).padStart(2, "0")}`),
        customerId: "daily",
        amountCents: 100n,
        status: "ACTIVE" as const,
      })),
    ];
    const trends = buildDailyTrends(purchases, [], date("2026-06-01"), date("2026-06-08"));
    const current = trends.at(-1);
    expect(current?.baselineFollowRate).toBe(50);
    expect(current?.followRate).toBe(50);
    expect(current?.rateRisk).toBe(false);
    expect(current?.risk).toBe(false);
  });

  it("groups red and black streak effects using the next day", () => {
    const purchases = Array.from({ length: 10 }, (_, index) => ({
      businessDate: date(`2026-06-${String(index + 1).padStart(2, "0")}`),
      customerId: "a",
      amountCents: BigInt(10000 + index * 100),
      status: "ACTIVE" as const,
    }));
    const plans = ["HIT", "HIT", "MISS", "MISS", "MISS", "HIT", "MISS", "HIT", "HIT", "PENDING"].map((result, index) => ({
      businessDate: date(`2026-06-${String(index + 1).padStart(2, "0")}`),
      result: result as "HIT" | "MISS" | "PENDING",
    }));
    const impacts = buildStreakImpact(buildDailyTrends(purchases, plans, date("2026-06-01"), date("2026-06-10")));
    expect(impacts.some((item) => item.bucket === "BLACK_3")).toBe(true);
    expect(impacts.every((item) => item.samples > 0)).toBe(true);
  });

  it("keeps exact red and black streak counts instead of grouping 3 plus", () => {
    const trends = [
      trendPoint("2026-06-01", "HIT", 1, 10, "10000"),
      trendPoint("2026-06-02", "HIT", 2, 20, "10000"),
      trendPoint("2026-06-03", "HIT", 3, 30, "10000"),
      trendPoint("2026-06-04", "HIT", 4, 40, "10000"),
      trendPoint("2026-06-05", "HIT", 5, 50, "10000"),
      trendPoint("2026-06-06", "MISS", 1, 60, "10000"),
      trendPoint("2026-06-07", "MISS", 2, 70, "10000"),
      trendPoint("2026-06-08", "MISS", 3, 80, "10000"),
      trendPoint("2026-06-09", "MISS", 4, 90, "10000"),
      trendPoint("2026-06-10", "PENDING", 0, 100, "10000"),
    ];
    const impacts = buildStreakImpact(trends);

    expect(impacts.find((item) => item.bucket === "RED_5")).toMatchObject({ samples: 1, nextDayFollowRate: 60 });
    expect(impacts.find((item) => item.bucket === "BLACK_4")).toMatchObject({ samples: 1, nextDayFollowRate: 100 });
    expect(impacts.some((item) => String(item.bucket) === "RED_3_PLUS" || String(item.bucket) === "BLACK_3_PLUS")).toBe(false);
    expect(currentStreakBucket(trends)).toBe("BLACK_4");
  });

  it("uses the latest exact settled streak as the current reference", () => {
    const trends = [
      trendPoint("2026-06-01", "HIT", 1, 20, "10000"),
      trendPoint("2026-06-02", "HIT", 2, 30, "10000"),
      trendPoint("2026-06-03", "HIT", 3, 40, "10000"),
      trendPoint("2026-06-04", "HIT", 4, 50, "10000"),
      trendPoint("2026-06-05", "HIT", 5, 60, "10000"),
      trendPoint("2026-06-06", "PENDING", 0, 70, "10000"),
    ];

    expect(currentStreakBucket(trends)).toBe("RED_5");
  });

  it("averages follow rates after matching streak states", () => {
    const impacts = buildStreakImpact([
      trendPoint("2026-06-01", "MISS", 1, 40, "10000"),
      trendPoint("2026-06-02", "HIT", 1, 80, "20000"),
      trendPoint("2026-06-03", "MISS", 1, 20, "30000"),
      trendPoint("2026-06-04", "PENDING", 0, 40, "60000"),
    ]);
    const blackOne = impacts.find((item) => item.bucket === "BLACK_1");

    expect(blackOne?.samples).toBe(2);
    expect(blackOne?.nextDayFollowRate).toBe(60);
  });

  it("finds the latest settled streak bucket and historical follow average", () => {
    const trends = [
      trendPoint("2026-06-01", "MISS", 1, 40, "10000"),
      trendPoint("2026-06-02", "MISS", 2, 60, "20000"),
      trendPoint("2026-06-03", "PENDING", 0, 80, "30000"),
    ];

    expect(currentStreakBucket(trends)).toBe("BLACK_2");
    expect(averageTrendFollowRate(trends)).toBe(60);
  });

  it("does not combine group filtering with customer-scoped trend queries", () => {
    const where = buildAnalyticsPurchaseWhere({
      fetchStart: date("2026-05-01"),
      end: date("2026-06-01"),
      salespersonId: "sales-1",
      groupId: "current-group",
      customerId: "customer-1",
    });

    expect(where).toEqual({
      businessDate: { gte: date("2026-05-01"), lte: date("2026-06-01") },
      salespersonId: "sales-1",
      customerId: "customer-1",
    });
  });

  it("uses the customer's current group for group-scoped trend queries", () => {
    const where = buildAnalyticsPurchaseWhere({
      fetchStart: date("2026-05-01"),
      end: date("2026-06-01"),
      groupId: "group-1",
    });

    expect(where).toEqual({
      businessDate: { gte: date("2026-05-01"), lte: date("2026-06-01") },
      customer: { is: { groupId: "group-1" } },
    });
  });
});
