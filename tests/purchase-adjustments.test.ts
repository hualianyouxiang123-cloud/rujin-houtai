import { describe, expect, it } from "vitest";
import { adjustmentSnapshotStatus, adjustmentSnapshotVersion, adjustmentStaleReason } from "../lib/purchase-adjustments";

describe("purchase adjustment approval safety", () => {
  it("reads the purchase version saved with an adjustment request", () => {
    expect(adjustmentSnapshotVersion({ version: 3 })).toBe(3);
    expect(adjustmentSnapshotVersion({ version: "3" })).toBeNull();
    expect(adjustmentSnapshotVersion(null)).toBeNull();
  });

  it("reads the purchase status saved with an adjustment request", () => {
    expect(adjustmentSnapshotStatus({ status: "ACTIVE" })).toBe("ACTIVE");
    expect(adjustmentSnapshotStatus({ status: "VOIDED" })).toBe("VOIDED");
    expect(adjustmentSnapshotStatus({ status: "UNKNOWN" })).toBeNull();
  });

  it("rejects an old request after the purchase changes", () => {
    expect(adjustmentStaleReason(
      { version: 2 },
      { version: 3, status: "ACTIVE" },
      "UPDATE",
    )).toBe("VERSION_CHANGED");
  });

  it("does not allow an update request to reactivate a voided purchase", () => {
    expect(adjustmentStaleReason(
      { version: 2, status: "ACTIVE" },
      { version: 2, status: "VOIDED" },
      "UPDATE",
    )).toBe("VOIDED_PURCHASE");
  });

  it("allows a deliberate re-entry when the request snapshot was already voided", () => {
    expect(adjustmentStaleReason(
      { version: 2, status: "VOIDED" },
      { version: 2, status: "VOIDED" },
      "UPDATE",
    )).toBeNull();
  });

  it("accepts a request while its purchase snapshot is still current", () => {
    expect(adjustmentStaleReason(
      { version: 2 },
      { version: 2, status: "ACTIVE" },
      "UPDATE",
    )).toBeNull();
  });
});
