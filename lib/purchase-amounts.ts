import {
  regularPaymentAmountsData,
  regularPaymentAmountsFromState,
  type RegularPaymentAmountState,
  type RegularPaymentAmounts,
  type RegularPaymentMethod,
} from "./payment-methods";

type PurchaseAmountState = {
  amountCents: bigint | number | string;
  specialTicketAmountCents?: bigint | number | string | null;
};

function toBigInt(value: bigint | number | string | null | undefined) {
  if (value === null || value === undefined) return 0n;
  return BigInt(value);
}

export function purchaseRegularAmountCents(purchase: PurchaseAmountState) {
  const total = toBigInt(purchase.amountCents);
  const special = toBigInt(purchase.specialTicketAmountCents);
  const regular = total - special;
  return regular > 0n ? regular : 0n;
}

export function nextPurchaseAmounts(
  existing: PurchaseAmountState | null | undefined,
  incomingAmountCents: bigint,
  isSpecialTicket: boolean,
) {
  const currentTotal = toBigInt(existing?.amountCents);
  const currentSpecial = toBigInt(existing?.specialTicketAmountCents);

  if (isSpecialTicket) {
    return {
      amountCents: currentTotal + incomingAmountCents,
      specialTicketAmountCents: currentSpecial + incomingAmountCents,
    };
  }

  return {
    amountCents: incomingAmountCents + currentSpecial,
    specialTicketAmountCents: currentSpecial,
  };
}

export function nextRegularPaymentMethod<T extends string>(
  existing: { regularPaymentMethod?: T | null } | null | undefined,
  incomingPaymentMethod: T | null | undefined,
  isSpecialTicket: boolean,
) {
  return isSpecialTicket ? existing?.regularPaymentMethod ?? null : incomingPaymentMethod ?? null;
}

export function nextRegularPaymentAmounts(
  existing: RegularPaymentAmountState | null | undefined,
  incomingAmounts: RegularPaymentAmounts | null | undefined,
  isSpecialTicket: boolean,
) {
  const amounts = isSpecialTicket
    ? regularPaymentAmountsFromState(existing)
    : incomingAmounts;
  if (!amounts) throw new Error("尚未选择客户支付方式");
  return regularPaymentAmountsData(amounts);
}

export function singleRegularPaymentAmounts(method: RegularPaymentMethod, amountCents: bigint): RegularPaymentAmounts {
  return {
    WECHAT_TRANSFER: method === "WECHAT_TRANSFER" ? amountCents : 0n,
    DISTRIBUTION_CODE: method === "DISTRIBUTION_CODE" ? amountCents : 0n,
    ALIPAY: method === "ALIPAY" ? amountCents : 0n,
  };
}
