import { describe, expect, it } from "vitest";
import { nextPurchaseVoidState, purchaseAmountParts } from "../lib/purchase-void";

describe("purchase void scope", () => {
  it("requires a scope for mixed regular and special ticket records", () => {
    expect(() => nextPurchaseVoidState({
      amountCents: 14800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: "WECHAT_TRANSFER",
    })).toThrow("请选择作废普通单或特殊票单");
  });

  it("voids only regular amount and keeps special ticket amount", () => {
    const next = nextPurchaseVoidState({
      amountCents: 14800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: "WECHAT_TRANSFER",
    }, "REGULAR");

    expect(next).toEqual({
      amountCents: 4800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: null,
      regularWechatAmountCents: 0n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 0n,
      status: "ACTIVE",
    });
    expect(purchaseAmountParts(next)).toEqual({ total: 4800n, special: 4800n, regular: 0n });
  });

  it("voids only special ticket amount and keeps regular amount", () => {
    const next = nextPurchaseVoidState({
      amountCents: 14800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: "DISTRIBUTION_CODE",
    }, "SPECIAL");

    expect(next).toEqual({
      amountCents: 10000n,
      specialTicketAmountCents: 0n,
      regularPaymentMethod: "DISTRIBUTION_CODE",
      regularWechatAmountCents: 0n,
      regularDistributionAmountCents: 10000n,
      regularAlipayAmountCents: 0n,
      status: "ACTIVE",
    });
    expect(purchaseAmountParts(next)).toEqual({ total: 10000n, special: 0n, regular: 10000n });
  });

  it("voids a pure regular record as a whole record", () => {
    expect(nextPurchaseVoidState({
      amountCents: 10000n,
      specialTicketAmountCents: 0n,
      regularPaymentMethod: "ALIPAY",
      regularWechatAmountCents: 0n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 10000n,
    })).toEqual({
      amountCents: 10000n,
      specialTicketAmountCents: 0n,
      regularPaymentMethod: "ALIPAY",
      regularWechatAmountCents: 0n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 10000n,
      status: "VOIDED",
    });
  });

  it("voids a pure special ticket record as a whole record", () => {
    expect(nextPurchaseVoidState({
      amountCents: 4800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: null,
    })).toEqual({
      amountCents: 4800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: null,
      regularWechatAmountCents: 0n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 0n,
      status: "VOIDED",
    });
  });

  it("keeps a mixed payment breakdown when only the special ticket is voided", () => {
    expect(nextPurchaseVoidState({
      amountCents: 14800n,
      specialTicketAmountCents: 4800n,
      regularPaymentMethod: null,
      regularWechatAmountCents: 5000n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 5000n,
    }, "SPECIAL")).toEqual({
      amountCents: 10000n,
      specialTicketAmountCents: 0n,
      regularPaymentMethod: null,
      regularWechatAmountCents: 5000n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 5000n,
      status: "ACTIVE",
    });
  });
});
