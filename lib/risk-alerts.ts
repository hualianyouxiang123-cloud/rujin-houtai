export type RiskScope = "SALESPERSON" | "GROUP" | "CUSTOMER";
export type RiskType = "FOLLOW_RATE" | "AMOUNT" | "NO_FOLLOW";
export type GroupedRiskType = RiskType | "COMBINED";

export type RiskAlertIssue = {
  key: string;
  type: RiskType;
  reason: string;
  currentFollowRate?: number;
  baselineFollowRate?: number;
  actualAmountCents?: string;
  expectedAmountCents?: string;
  blackStreak?: number;
  isThousandCustomer?: boolean;
  thousandCustomerReason?: string;
};

export type RawRiskAlert = {
  key?: string;
  scope: RiskScope;
  type: RiskType;
  salespersonId: string;
  salespersonName: string;
  groupId?: string;
  groupName?: string;
  customerId?: string;
  customerName?: string;
  currentFollowRate?: number;
  baselineFollowRate?: number;
  groupFollowRate?: number;
  groupBaselineFollowRate?: number;
  groupFollowerCount?: number;
  groupActiveCustomerCount?: number;
  groupTotalCustomerCount?: number;
  groupCoverageRate?: number;
  groupAmountCents?: string;
  actualAmountCents?: string;
  expectedAmountCents?: string;
  blackStreak?: number;
  isThousandCustomer?: boolean;
  thousandCustomerReason?: string;
  reason: string;
  handledAt?: Date | string;
  handledByName?: string;
};

export type GroupedRiskAlert = Omit<RawRiskAlert, "type"> & {
  key: string;
  type: GroupedRiskType;
  issueKeys: string[];
  issues: RiskAlertIssue[];
};

export function riskAlertKey(settlementDate: string, alert: RawRiskAlert) {
  return [
    settlementDate,
    alert.scope,
    alert.type,
    alert.salespersonId,
    alert.groupId ?? "-",
    alert.customerId ?? "-",
    alert.blackStreak ?? 0,
  ].join(":");
}

function groupedRiskAlertKey(settlementDate: string, alert: RawRiskAlert) {
  return [
    settlementDate,
    "GROUPED",
    alert.scope,
    alert.salespersonId,
    alert.groupId ?? "-",
    alert.customerId ?? "-",
  ].join(":");
}

function riskEntityName(alert: RawRiskAlert) {
  if (alert.scope === "SALESPERSON") return alert.salespersonName;
  if (alert.scope === "GROUP") return `${alert.salespersonName} · ${alert.groupName ?? "客户群"}`;
  return `${alert.groupName ?? "客户群"} · ${alert.customerName ?? "客户"}`;
}

function issueFrom(alert: RawRiskAlert): RiskAlertIssue {
  return {
    key: alert.key ?? "",
    type: alert.type,
    reason: alert.reason,
    currentFollowRate: alert.currentFollowRate,
    baselineFollowRate: alert.baselineFollowRate,
    actualAmountCents: alert.actualAmountCents,
    expectedAmountCents: alert.expectedAmountCents,
    blackStreak: alert.blackStreak,
    isThousandCustomer: alert.isThousandCustomer,
    thousandCustomerReason: alert.thousandCustomerReason,
  };
}

function summaryFor(alert: RawRiskAlert, issues: RiskAlertIssue[]) {
  if (issues.length === 1) return issues[0].reason;
  const labels = issues.map((issue) => {
    if (issue.type === "FOLLOW_RATE") return "跟单率下降";
    if (issue.type === "AMOUNT") return "金额未达预期";
    return "客户未跟单";
  });
  return `${riskEntityName(alert)} 有 ${issues.length} 项异常：${labels.join("、")}`;
}

export function groupRiskAlerts(settlementDate: string, alerts: RawRiskAlert[]) {
  const groups = new Map<string, RawRiskAlert[]>();
  for (const alert of alerts) {
    const keyed = { ...alert, key: alert.key ?? riskAlertKey(settlementDate, alert) };
    const groupKey = groupedRiskAlertKey(settlementDate, keyed);
    const rows = groups.get(groupKey);
    if (rows) rows.push(keyed);
    else groups.set(groupKey, [keyed]);
  }

  return [...groups.entries()].map(([key, groupedAlerts]) => {
    const [first] = groupedAlerts;
    const issues = groupedAlerts.map(issueFrom);
    const issueTypes = new Set(issues.map((issue) => issue.type));
    const thousandIssue = issues.find((issue) => issue.isThousandCustomer);
    return {
      ...first,
      isThousandCustomer: Boolean(thousandIssue) || first.isThousandCustomer,
      thousandCustomerReason: thousandIssue?.thousandCustomerReason ?? first.thousandCustomerReason,
      key,
      type: issueTypes.size > 1 ? "COMBINED" : first.type,
      reason: summaryFor(first, issues),
      issueKeys: issues.map((issue) => issue.key),
      issues,
    } satisfies GroupedRiskAlert;
  });
}
