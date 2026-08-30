import {
  clearRegularPaymentAmountsData,
  regularPaymentAmountsData,
  regularPaymentAmountsFromState,
  type RegularPaymentAmountState,
} from "./payment-methods";

export const purchaseVoidScopes = ["REGULAR", "SPECIAL"] as const;

export type PurchaseVoidScope = (typeof purchaseVoidScopes)[number];

type PurchaseAmountOnly = {
  amountCents: bigint | number | string;
  specialTicketAmountCents?: bigint | number | string | null;
};

type PurchaseAmountState = PurchaseAmountOnly & RegularPaymentAmountState;

function cents(value: bigint | number | string | null | undefined) {
  return BigInt(value ?? 0);
}

export function purchaseAmountParts(purchase: PurchaseAmountOnly) {
  const total = cents(purchase.amountCents);
  const special = cents(purchase.specialTicketAmountCents);
  const regular = total > special ? total - special : 0n;
  return { total, special, regular };
}

export function nextPurchaseVoidState(
  purchase: PurchaseAmountState,
  scope?: PurchaseVoidScope,
) {
  const { total, special, regular } = purchaseAmountParts(purchase);
  const hasRegular = regular > 0n;
  const hasSpecial = special > 0n;
  const preservedPaymentAmounts = regularPaymentAmountsData(regularPaymentAmountsFromState(purchase));

  if (!scope && hasRegular && hasSpecial) {
    throw new Error("该记录同时包含普通单和特殊票单，请选择作废普通单或特殊票单");
  }

  if (scope === "REGULAR") {
    if (!hasRegular) throw new Error("该记录没有可作废的普通单");
    if (hasSpecial) {
      return {
        amountCents: special,
        specialTicketAmountCents: special,
        ...clearRegularPaymentAmountsData(),
        status: "ACTIVE" as const,
      };
    }
    return {
      amountCents: total,
      specialTicketAmountCents: special,
      ...preservedPaymentAmounts,
      status: "VOIDED" as const,
    };
  }

  if (scope === "SPECIAL") {
    if (!hasSpecial) throw new Error("该记录没有可作废的特殊票单");
    if (hasRegular) {
      return {
        amountCents: regular,
        specialTicketAmountCents: 0n,
        ...preservedPaymentAmounts,
        status: "ACTIVE" as const,
      };
    }
  }

  return {
    amountCents: total,
    specialTicketAmountCents: special,
    ...preservedPaymentAmounts,
    status: "VOIDED" as const,
  };
}
