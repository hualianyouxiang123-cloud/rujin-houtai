import { describe, expect, it } from "vitest";
import {
  MULTI_VARIANT_PLANS_ENABLED,
  contextualPlanVariantLabel,
  multiVariantPlanSessions,
} from "../lib/plan-sessions";

describe("plan session display mode", () => {
  it("runs new business dates in single-plan mode", () => {
    expect(MULTI_VARIANT_PLANS_ENABLED).toBe(false);
    const plans = [
      { businessDate: "2026-08-26", sessionKey: "early", variantKey: "A", variantName: "保守" },
      { businessDate: "2026-08-26", sessionKey: "late", variantKey: "A", variantName: "保守" },
    ];
    const multi = multiVariantPlanSessions(plans);
    expect(contextualPlanVariantLabel(plans[0], multi)).toBe("");
    expect(contextualPlanVariantLabel(plans[1], multi)).toBe("");
  });

  it("keeps labels for historical sessions that really have multiple variants", () => {
    const plans = [
      { businessDate: "2026-08-25", sessionKey: "late", variantKey: "A", variantName: "保守" },
      { businessDate: "2026-08-25", sessionKey: "late", variantKey: "B", variantName: "激进" },
    ];
    const multi = multiVariantPlanSessions(plans);
    expect(contextualPlanVariantLabel(plans[0], multi)).toBe("A方案 · 保守");
    expect(contextualPlanVariantLabel(plans[1], multi)).toBe("B方案 · 激进");
  });

  it("does not combine variants from different business dates", () => {
    const plans = [
      { businessDate: "2026-08-24", sessionKey: "late", variantKey: "A", variantName: "保守" },
      { businessDate: "2026-08-25", sessionKey: "late", variantKey: "B", variantName: "激进" },
    ];
    const multi = multiVariantPlanSessions(plans);
    expect(contextualPlanVariantLabel(plans[0], multi)).toBe("");
    expect(contextualPlanVariantLabel(plans[1], multi)).toBe("");
  });
});
