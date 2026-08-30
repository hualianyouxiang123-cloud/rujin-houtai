import { describe, expect, it } from "vitest";
import { purchaseOwnerData, purchaseOwnerMatches } from "../lib/purchase-ownership";

describe("purchase ownership after customer transfer", () => {
  const oldOwner = { salespersonId: "sales-old", groupId: "group-old" };
  const newOwner = { salespersonId: "sales-new", groupId: "group-new" };

  it("detects a purchase that still belongs to the previous salesperson", () => {
    expect(purchaseOwnerMatches(oldOwner, newOwner)).toBe(false);
  });

  it("uses the customer's current salesperson and group for the next write", () => {
    expect(purchaseOwnerData(newOwner)).toEqual(newOwner);
    expect(purchaseOwnerMatches(purchaseOwnerData(newOwner), newOwner)).toBe(true);
  });
});
