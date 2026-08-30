import { describe, expect, it } from "vitest";
import { planDeletionBlockedReason } from "../lib/plan-deletion";

describe("plan deletion safeguards", () => {
  it("allows an unused pending plan to be deleted", () => {
    expect(planDeletionBlockedReason({
      settledCount: 0,
      purchaseCount: 0,
      adjustmentCount: 0,
      payoutCount: 0,
    })).toBeNull();
  });

  it("keeps purchase history protected even after a purchase is voided", () => {
    expect(planDeletionBlockedReason({
      settledCount: 0,
      purchaseCount: 1,
      adjustmentCount: 0,
      payoutCount: 0,
    })).toContain("入金历史");
  });

  it("does not delete settled plans", () => {
    expect(planDeletionBlockedReason({
      settledCount: 1,
      purchaseCount: 0,
      adjustmentCount: 0,
      payoutCount: 0,
    })).toContain("已结算");
  });
});
