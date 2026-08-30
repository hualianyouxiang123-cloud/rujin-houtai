import { describe, expect, it } from "vitest";
import {
  regularPaymentAmountsData,
  regularPaymentAmountsFromState,
  regularPaymentAmountsTotal,
} from "../lib/payment-methods";
import { nextRegularPaymentAmounts } from "../lib/purchase-amounts";

describe("regular payment amount breakdown", () => {
  it("stores two payment methods without a legacy single-method value", () => {
    const amounts = { WECHAT_TRANSFER: 5000n, DISTRIBUTION_CODE: 0n, ALIPAY: 5000n };
    expect(regularPaymentAmountsTotal(amounts)).toBe(10000n);
    expect(regularPaymentAmountsData(amounts)).toEqual({
      regularPaymentMethod: null,
      regularWechatAmountCents: 5000n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 5000n,
    });
  });

  it("keeps the existing regular breakdown when adding a special ticket", () => {
    const existing = {
      amountCents: 10000n,
      specialTicketAmountCents: 0n,
      regularPaymentMethod: null,
      regularWechatAmountCents: 5000n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 5000n,
    };
    expect(nextRegularPaymentAmounts(existing, null, true)).toEqual({
      regularPaymentMethod: null,
      regularWechatAmountCents: 5000n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 5000n,
    });
  });

  it("derives historical single-method amounts from the legacy field", () => {
    expect(regularPaymentAmountsFromState({
      amountCents: 12000n,
      specialTicketAmountCents: 2000n,
      regularPaymentMethod: "DISTRIBUTION_CODE",
    })).toEqual({
      WECHAT_TRANSFER: 0n,
      DISTRIBUTION_CODE: 10000n,
      ALIPAY: 0n,
    });
  });
});
