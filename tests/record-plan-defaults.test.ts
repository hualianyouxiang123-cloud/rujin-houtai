import { describe, expect, it } from "vitest";
import {
  emptyRecordPlanDefaults,
  parseRecordPlanDefaults,
  resolveRecordSessionKey,
  resolveRecordVariantKey,
} from "../lib/record-plan-defaults";

describe("record plan defaults", () => {
  it("parses valid preferences and ignores invalid browser data", () => {
    expect(parseRecordPlanDefaults('{"sessionKey":"early","variantKey":"B"}')).toEqual({ sessionKey: "early", variantKey: "B" });
    expect(parseRecordPlanDefaults("not json")).toEqual(emptyRecordPlanDefaults);
    expect(parseRecordPlanDefaults('{"sessionKey":1,"variantKey":false}')).toEqual(emptyRecordPlanDefaults);
  });

  it("keeps a valid temporary session choice before the saved default", () => {
    const sessions = [{ sessionKey: "early" }, { sessionKey: "late" }];
    expect(resolveRecordSessionKey(sessions, "late", "early")).toBe("late");
    expect(resolveRecordSessionKey(sessions, "", "early")).toBe("early");
  });

  it("falls back safely when a saved session no longer exists", () => {
    expect(resolveRecordSessionKey([{ sessionKey: "late" }], "", "early")).toBe("late");
    expect(resolveRecordSessionKey([{ sessionKey: "late" }, { sessionKey: "night" }], "", "early")).toBe("");
  });

  it("uses a valid saved variant and clears it for special tickets", () => {
    const plans = [{ variantKey: "A" }, { variantKey: "B" }];
    expect(resolveRecordVariantKey(plans, "", "B")).toBe("B");
    expect(resolveRecordVariantKey(plans, "A", "B")).toBe("A");
    expect(resolveRecordVariantKey(plans, "", "B", true)).toBe("");
    expect(resolveRecordVariantKey([{ variantKey: "A" }], "", "B")).toBe("A");
  });
});
