"use client";

import { regularPaymentMethodLabels, regularPaymentMethods, type RegularPaymentMethod } from "@/lib/payment-methods";

type PaymentMethodSummaryCardProps = {
  totals?: Partial<Record<RegularPaymentMethod, string>>;
  formatAmount: (cents: string | number | bigint | undefined) => string;
};

export function PaymentMethodSummaryCard({ totals, formatAmount }: PaymentMethodSummaryCardProps) {
  return (
    <article className="metric payment-method-summary-card">
      <span>今日收款方式</span>
      <div className="payment-method-summary-list">
        {regularPaymentMethods.map((method) => (
          <span key={method}>
            <em>{regularPaymentMethodLabels[method]}</em>
            <b>{formatAmount(totals?.[method] ?? "0")}</b>
          </span>
        ))}
      </div>
      <small>仅统计普通入金</small>
    </article>
  );
}
