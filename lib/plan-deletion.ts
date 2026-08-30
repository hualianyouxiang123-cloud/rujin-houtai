export type PlanDeletionUsage = {
  settledCount: number;
  purchaseCount: number;
  adjustmentCount: number;
  payoutCount: number;
};

export function planDeletionBlockedReason(usage: PlanDeletionUsage) {
  if (usage.settledCount > 0) return "已结算为红或黑的方案不能删除";
  if (usage.purchaseCount > 0) return `已有 ${usage.purchaseCount} 条入金历史（包含作废记录），不能删除`;
  if (usage.adjustmentCount > 0) return `已有 ${usage.adjustmentCount} 条金额审批历史，不能删除`;
  if (usage.payoutCount > 0) return `已有 ${usage.payoutCount} 条派奖历史，不能删除`;
  return null;
}
