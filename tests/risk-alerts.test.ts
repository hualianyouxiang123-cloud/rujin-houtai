import { describe, expect, it } from "vitest";
import { customerMediaKinds } from "../lib/customer-media";
import { groupRiskAlerts, type RawRiskAlert } from "../lib/risk-alerts";

describe("risk alert grouping", () => {
  it("groups follow-rate and amount risks for the same group into one handled alert", () => {
    const common = {
      scope: "GROUP",
      salespersonId: "sales-1",
      salespersonName: "张三",
      groupId: "group-1",
      groupName: "一群",
      groupFollowRate: 45.45,
      groupBaselineFollowRate: 61.2,
      groupFollowerCount: 10,
      groupActiveCustomerCount: 22,
      groupTotalCustomerCount: 80,
      groupCoverageRate: 12.5,
      groupAmountCents: "120000",
    } satisfies Pick<
      RawRiskAlert,
      | "scope"
      | "salespersonId"
      | "salespersonName"
      | "groupId"
      | "groupName"
      | "groupFollowRate"
      | "groupBaselineFollowRate"
      | "groupFollowerCount"
      | "groupActiveCustomerCount"
      | "groupTotalCustomerCount"
      | "groupCoverageRate"
      | "groupAmountCents"
    >;

    const grouped = groupRiskAlerts("2026-06-21", [
      {
        ...common,
        type: "FOLLOW_RATE",
        currentFollowRate: 20,
        baselineFollowRate: 50,
        reason: "张三 · 一群 跟单率下降（当前 20%，前7日均值 50%）",
      },
      {
        ...common,
        type: "AMOUNT",
        actualAmountCents: "10000",
        expectedAmountCents: "40000",
        blackStreak: 2,
        reason: "张三 · 一群 已连黑2期，今日金额 ¥100.00 未达到预期 ¥400.00",
      },
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].type).toBe("COMBINED");
    expect(grouped[0].key).toBe("2026-06-21:GROUPED:GROUP:sales-1:group-1:-");
    expect(grouped[0].issueKeys).toHaveLength(2);
    expect(grouped[0].issues).toHaveLength(2);
    expect(grouped[0].groupFollowRate).toBe(45.45);
    expect(grouped[0].groupFollowerCount).toBe(10);
    expect(grouped[0].groupActiveCustomerCount).toBe(22);
    expect(grouped[0].groupTotalCustomerCount).toBe(80);
  });

  it("keeps thousand customer flags inside grouped customer alerts", () => {
    const grouped = groupRiskAlerts("2026-07-06", [
      {
        scope: "CUSTOMER",
        type: "NO_FOLLOW",
        salespersonId: "sales-1",
        salespersonName: "张三",
        groupId: "group-1",
        groupName: "一群",
        customerId: "customer-1",
        customerName: "客户A",
        actualAmountCents: "0",
        isThousandCustomer: true,
        thousandCustomerReason: "任意连续7天有效入金累计达到 ¥1,000",
        reason: "客户A 是千元客户，今日未跟单",
      },
      {
        scope: "CUSTOMER",
        type: "AMOUNT",
        salespersonId: "sales-1",
        salespersonName: "张三",
        groupId: "group-1",
        groupName: "一群",
        customerId: "customer-1",
        customerName: "客户A",
        actualAmountCents: "10000",
        expectedAmountCents: "30000",
        isThousandCustomer: true,
        thousandCustomerReason: "任意连续7天有效入金累计达到 ¥1,000",
        reason: "客户A 是千元客户，今日金额偏低",
      },
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].isThousandCustomer).toBe(true);
    expect(grouped[0].thousandCustomerReason).toContain("¥1,000");
    expect(grouped[0].issues).toHaveLength(2);
    expect(grouped[0].issues.every((issue) => issue.isThousandCustomer)).toBe(true);
  });
});

describe("customer media kinds", () => {
  it("keeps receipt QR media and removes avatar media", () => {
    expect(customerMediaKinds).toEqual(["wechat", "alipay"]);
    expect(customerMediaKinds).not.toContain("avatar");
  });
});
