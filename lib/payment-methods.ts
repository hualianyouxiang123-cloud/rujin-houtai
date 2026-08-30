export const regularPaymentMethods = ["WECHAT_TRANSFER", "DISTRIBUTION_CODE", "ALIPAY"] as const;

export type RegularPaymentMethod = (typeof regularPaymentMethods)[number];

export type RegularPaymentAmounts<T = bigint> = Record<RegularPaymentMethod, T>;

export type RegularPaymentAmountState = {
  amountCents?: bigint | number | string | null;
  specialTicketAmountCents?: bigint | number | string | null;
  regularPaymentMethod?: RegularPaymentMethod | null;
  regularWechatAmountCents?: bigint | number | string | null;
  regularDistributionAmountCents?: bigint | number | string | null;
  regularAlipayAmountCents?: bigint | number | string | null;
};

export const regularPaymentMethodLabels: Record<RegularPaymentMethod, string> = {
  WECHAT_TRANSFER: "微信转账",
  DISTRIBUTION_CODE: "分销码",
  ALIPAY: "支付宝",
};

export function regularPaymentMethodLabel(method: string | null | undefined) {
  return regularPaymentMethods.includes(method as RegularPaymentMethod)
    ? regularPaymentMethodLabels[method as RegularPaymentMethod]
    : null;
}

export function emptyRegularPaymentMethodTotals<T>(zero: T): Record<RegularPaymentMethod, T> {
  return {
    WECHAT_TRANSFER: zero,
    DISTRIBUTION_CODE: zero,
    ALIPAY: zero,
  };
}

function cents(value: bigint | number | string | null | undefined) {
  return BigInt(value ?? 0);
}

export function regularPaymentAmountsFromState(state: RegularPaymentAmountState | null | undefined): RegularPaymentAmounts {
  const amounts = {
    WECHAT_TRANSFER: cents(state?.regularWechatAmountCents),
    DISTRIBUTION_CODE: cents(state?.regularDistributionAmountCents),
    ALIPAY: cents(state?.regularAlipayAmountCents),
  };
  if (regularPaymentMethods.some((method) => amounts[method] > 0n)) return amounts;

  const regularAmount = (() => {
    const amount = cents(state?.amountCents);
    const special = cents(state?.specialTicketAmountCents);
    return amount > special ? amount - special : 0n;
  })();
  if (regularAmount > 0n && state?.regularPaymentMethod) {
    amounts[state.regularPaymentMethod] = regularAmount;
  }
  return amounts;
}

export function regularPaymentAmountsTotal(amounts: RegularPaymentAmounts) {
  return regularPaymentMethods.reduce((sum, method) => sum + amounts[method], 0n);
}

export function regularPaymentAmountsData(amounts: RegularPaymentAmounts) {
  const selected = regularPaymentMethods.filter((method) => amounts[method] > 0n);
  return {
    regularPaymentMethod: selected.length === 1 ? selected[0] : null,
    regularWechatAmountCents: amounts.WECHAT_TRANSFER,
    regularDistributionAmountCents: amounts.DISTRIBUTION_CODE,
    regularAlipayAmountCents: amounts.ALIPAY,
  };
}

export function clearRegularPaymentAmountsData() {
  return regularPaymentAmountsData(emptyRegularPaymentMethodTotals(0n));
}
