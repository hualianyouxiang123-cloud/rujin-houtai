import { describe, expect, it } from "vitest";
import { normalizeFinalScore, planFormFinalScore, resolvedPlanFinalScore } from "../lib/plan-score";

describe("final score normalization", () => {
  it.each([
    ["2:1", "2:1"],
    ["2：1", "2:1"],
    ["2-1", "2:1"],
    [" 02 : 01 ", "2:1"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeFinalScore(input)).toBe(expected);
  });

  it("treats an empty score as missing", () => {
    expect(normalizeFinalScore("")).toBeNull();
    expect(normalizeFinalScore(null)).toBeNull();
  });

  it.each(["2", "2:1:0", "100:1", "-1:0", "a:b"])("rejects invalid score %s", (input) => {
    expect(() => normalizeFinalScore(input)).toThrow();
  });
});

describe("plan score isolation", () => {
  it("does not show the A score in an existing pending B plan", () => {
    expect(planFormFinalScore(
      { finalScore: null },
      { finalScore: "1:0" },
    )).toBe("");
  });

  it("keeps a new variant score empty when the primary plan is settled", () => {
    expect(planFormFinalScore(
      null,
      { finalScore: "1:0" },
      true,
    )).toBe("");
  });

  it("always clears the score while a plan result is pending", () => {
    expect(resolvedPlanFinalScore("PENDING", "1:0", "2:1")).toBeNull();
    expect(resolvedPlanFinalScore("HIT", undefined, "2:1")).toBe("2:1");
  });
});
