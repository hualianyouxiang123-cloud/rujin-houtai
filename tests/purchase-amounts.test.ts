import { describe, expect, it } from "vitest";
import { nextPurchaseAmounts, nextRegularPaymentMethod, purchaseRegularAmountCents } from "../lib/purchase-amounts";

describe("purchase special ticket amounts", () => {
  it("overwrites regular amount when recording regular purchase twice", () => {
    const first = { ...nextPurchaseAmounts(null, 10000n, false), regularPaymentMethod: nextRegularPaymentMethod(null, "WECHAT_TRANSFER", false) };
    const second = {
      ...nextPurchaseAmounts(first, 20000n, false),
      regularPaymentMethod: nextRegularPaymentMethod(first, "ALIPAY", false),
    };

    expect(second).toEqual({ amountCents: 20000n, specialTicketAmountCents: 0n, regularPaymentMethod: "ALIPAY" });
    expect(purchaseRegularAmountCents(second)).toBe(20000n);
  });

  it("adds special ticket amount after a regular purchase", () => {
    const first = { ...nextPurchaseAmounts(null, 10000n, false), regularPaymentMethod: nextRegularPaymentMethod(null, "WECHAT_TRANSFER", false) };
    const second = {
      ...nextPurchaseAmounts(first, 10000n, true),
      regularPaymentMethod: nextRegularPaymentMethod(first, null, true),
    };

    expect(second).toEqual({ amountCents: 20000n, specialTicketAmountCents: 10000n, regularPaymentMethod: "WECHAT_TRANSFER" });
    expect(purchaseRegularAmountCents(second)).toBe(10000n);
  });

  it("accumulates repeated special ticket purchases", () => {
    const first = { ...nextPurchaseAmounts(null, 10000n, true), regularPaymentMethod: nextRegularPaymentMethod(null, null, true) };
    const second = {
      ...nextPurchaseAmounts(first, 5000n, true),
      regularPaymentMethod: nextRegularPaymentMethod(first, null, true),
    };

    expect(second).toEqual({ amountCents: 15000n, specialTicketAmountCents: 15000n, regularPaymentMethod: null });
    expect(purchaseRegularAmountCents(second)).toBe(0n);
  });

  it("keeps special ticket amount when regular amount is overwritten", () => {
    const first = { ...nextPurchaseAmounts(null, 10000n, true), regularPaymentMethod: nextRegularPaymentMethod(null, null, true) };
    const second = {
      ...nextPurchaseAmounts(first, 20000n, false),
      regularPaymentMethod: nextRegularPaymentMethod(first, "DISTRIBUTION_CODE", false),
    };

    expect(second).toEqual({ amountCents: 30000n, specialTicketAmountCents: 10000n, regularPaymentMethod: "DISTRIBUTION_CODE" });
    expect(purchaseRegularAmountCents(second)).toBe(20000n);
  });
});
