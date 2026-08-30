"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { PortalUser } from "./portal-client";
import { TrendChart, type TrendPoint } from "./trend-chart";
import { SettingsPanel, type SettingsData } from "./settings-panel";
import { CustomersTab, type CustomersViewState } from "./customers-tab";
import { averageTrendFollowRate, buildStreakImpact, currentStreakBucket } from "@/lib/analytics";
import { portalFetch } from "@/lib/api-client";
import { newClientId } from "@/lib/client-id";
import { regularPaymentAmountsFromState, regularPaymentMethodLabels, regularPaymentMethods, type RegularPaymentMethod } from "@/lib/payment-methods";
import { PaymentMethodSummaryCard } from "./payment-method-summary-card";
import { isActionablePayoutRow, summarizePayoutRows } from "@/lib/payout-display";
import {
  emptyRecordPlanDefaults,
  parseRecordPlanDefaults,
  resolveRecordSessionKey,
  resolveRecordVariantKey,
  type RecordPlanDefaults,
} from "@/lib/record-plan-defaults";

type Group = { id: string; name: string; status: string; version: number; salespersonId: string; createdAt?: string; archivedAt?: string | null; archivedReason?: string | null; salesperson?: { displayName: string }; _count?: { customers: number } };
type Customer = { id: string; name: string; remarkName?: string | null; wechatQrUrl?: string | null; alipayQrUrl?: string | null; acquiredAt?: string | null; phone?: string; wechat?: string; status: string; note?: string | null; archivedAt?: string | null; archivedReason?: string | null; version: number; createdAt?: string; group: { id: string; name: string; status?: string }; salesperson: { id: string; displayName: string }; stats?: { followRate: number; denominatorDays: number; todayAmountCents: string; monthlyAmountCents: string; monthlyOrderDays: number; cumulativeAmountCents: string; activePurchaseCount: number } };
type RegularPaymentAmountFields = {
  regularPaymentMethod?: RegularPaymentMethod | null;
  regularWechatAmountCents?: string | null;
  regularDistributionAmountCents?: string | null;
  regularAlipayAmountCents?: string | null;
};
type Purchase = RegularPaymentAmountFields & { id: string; businessDate: string; sessionKey?: string; sessionName?: string; variantKey?: string; variantName?: string; amountCents: string; specialTicketAmountCents?: string; note?: string; status: "ACTIVE" | "VOIDED"; version: number; createdAt?: string; updatedAt?: string; customer: { id: string; name: string; remarkName?: string | null; wechatQrUrl?: string | null; alipayQrUrl?: string | null }; group: { id: string; name: string }; salesperson?: { id: string; displayName: string } };
type Plan = { id: string; businessDate: string; sessionKey: string; sessionName: string; variantKey: string; variantName: string; sortOrder: number; title: string; note?: string; odds?: string | null; result: "PENDING" | "HIT" | "MISS"; finalScore?: string | null; version: number };
type Payout = Purchase & { plan?: Plan; autoPayoutBaseCents: string; expectedCents: string; paidCents: string; differenceCents: string; payoutStatus: string };
type SpecialTicketPayout = {
  id: string;
  businessDate: string;
  sessionKey?: string;
  sessionName?: string;
  variantKey?: string;
  variantName?: string;
  amountCents: string;
  specialTicketAmountCents: string;
  regularAmountCents: string;
  customer: { id: string; name: string; remarkName?: string | null };
  group: { id: string; name: string };
  salesperson: { id: string; displayName: string };
  handled: boolean;
  handledAt?: string | null;
  handledByName?: string | null;
};
type SpecialTicketPayoutResponse = { businessDate: string; rows: SpecialTicketPayout[] };
type Account = { id: string; username: string; displayName: string; role: string; portalSlug?: string; active: boolean };
type RiskIssue = {
  key: string;
  type: "FOLLOW_RATE" | "AMOUNT" | "NO_FOLLOW";
  reason: string;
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
};
type RiskAlert = {
  key: string;
  scope: "SALESPERSON" | "GROUP" | "CUSTOMER";
  type: "FOLLOW_RATE" | "AMOUNT" | "NO_FOLLOW" | "COMBINED";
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
  issues?: RiskIssue[];
  handledAt?: string;
  handledByName?: string;
};
type RiskGroupStat = {
  id: string;
  name: string;
  salespersonId: string;
  salespersonName: string;
  groupFollowRate?: number;
  groupBaselineFollowRate?: number;
  groupFollowerCount?: number;
  groupActiveCustomerCount?: number;
  groupTotalCustomerCount?: number;
  groupCoverageRate?: number;
  groupAmountCents?: string;
};
type RiskSummary = {
  settlementDate: string;
  dayLabel?: string;
  reviewDateLabel?: string;
  title: string;
  description?: string;
  phase?: "YESTERDAY_RECAP" | "FOLLOW_UP" | "SECOND_FOLLOW_UP" | "CLOSE_RECAP" | "EXPLICIT_RECAP";
  groupStats?: RiskGroupStat[];
  alerts: RiskAlert[];
};
type DashboardSummary = {
  businessDate: string;
  todayPurchaseCount: number;
  todayAmountCents: string;
  todayRegularAmountCents?: string;
  todaySpecialTicketAmountCents: string;
  todaySessionAmountCents?: Array<{
    sessionKey: string;
    sessionName: string;
    variantKey?: string;
    variantName?: string;
    sortOrder?: number;
    amountCents: string;
    specialTicketAmountCents: string;
    regularAmountCents?: string;
    paymentMethodAmountCents?: Record<RegularPaymentMethod, string>;
    purchaseCount: number;
  }>;
  todayPaymentMethodAmountCents?: Record<RegularPaymentMethod, string>;
  pendingPayoutCount: number;
  pendingPayoutAmountCents: string;
  pendingPayoutBySalesperson?: Array<{
    salespersonId: string;
    salespersonName: string;
    pendingPayoutCount: number;
    pendingPayoutAmountCents: string;
  }>;
  pendingAdjustmentCount: number;
  monthlyPerformanceCents: string;
  monthlyPerformanceAdjustmentCents?: string;
  monthlyCommissionCents: string;
  todayPlans?: Plan[];
  yesterdayPlans?: Plan[];
  todayPlan: Plan | null;
  yesterdayPlan: Plan | null;
};
type DailyCloseSnapshot = {
  purchaseCount: number;
  receivedAmountCents: string;
  regularAmountCents: string | null;
  specialTicketAmountCents: string | null;
  regularWechatAmountCents: string | null;
  regularDistributionAmountCents: string | null;
  regularAlipayAmountCents: string | null;
  regularSessionAmounts?: SessionRegularAmount[] | null;
  confirmedAt?: string | null;
  changedAfterConfirmation?: boolean;
};
type SessionRegularAmount = {
  sessionKey: string;
  sessionName: string;
  variantKey?: string;
  variantName?: string;
  sortOrder: number;
  amountCents: string;
};
type DailyCloseView = {
  selectedDate: string;
  activeDate: string;
  eligibleDate: string;
  nextRolloverAt: string;
  status: "NO_DATA" | "UNCONFIRMED" | "CONFIRMED" | "CHANGED_AFTER_CONFIRMATION";
  hasRecords: boolean;
  pendingAdjustmentCount: number;
  canConfirm: boolean;
  current: Omit<DailyCloseSnapshot, "confirmedAt" | "changedAfterConfirmation">;
  confirmed: DailyCloseSnapshot | null;
};
type SalesManagementPurchase = RegularPaymentAmountFields & {
  id: string;
  businessDate: string;
  sessionKey?: string;
  sessionName?: string;
  variantKey?: string;
  variantName?: string;
  amountCents: string;
  specialTicketAmountCents?: string | null;
  note?: string | null;
  createdAt?: string;
  updatedAt?: string;
  customer: { id: string; name: string; remarkName?: string | null };
  group: { id: string; name: string };
};
type SalesManagement = {
  date: string;
  pendingAdjustmentCount: number;
  companyRevenue: {
    amountCents: string;
    purchaseCount: number;
    customerCount: number;
    periodStartDate: string;
    lastResetDate?: string | null;
  };
  dailyRevenue: {
    amountCents: string;
    purchaseCount: number;
    customerCount: number;
    businessDate: string;
  };
  rows: Array<{
    salespersonId: string;
    salespersonName: string;
    username: string;
    portalSlug?: string | null;
    active: boolean;
    status: "NO_DATA" | "CONFIRMED" | "UNCONFIRMED" | "CHANGED_AFTER_CONFIRMATION";
    confirmedAt?: string | null;
    confirmedCount: number;
    confirmedAmountCents: string;
    confirmedRegularAmountCents?: string | null;
    confirmedSpecialTicketAmountCents?: string | null;
    confirmedPaymentMethodAmountCents?: Record<RegularPaymentMethod, string> | null;
    changedAfterConfirmation: boolean;
    reopenedAt?: string | null;
    currentCount: number;
    currentAmountCents: string;
    currentSpecialTicketAmountCents: string;
    currentSessionRegularAmounts: SessionRegularAmount[];
    confirmedSessionRegularAmounts?: SessionRegularAmount[] | null;
    paymentMethodAmountCents: Record<RegularPaymentMethod, string>;
    commissionBaseCents: string;
    commissionAdjustmentCents?: string;
    commissionCents: string;
    commissionResetDate?: string | null;
    activeGroupCount: number;
    archivedGroupCount: number;
    activeGroupsThisMonthCount: number;
    archivedGroupsThisMonthCount: number;
    activeCustomerCount: number;
    archivedCustomerCount: number;
    activeCustomersThisMonthCount: number;
    archivedThisMonthCustomerCount: number;
    purchases?: SalesManagementPurchase[];
    monthlySales: Array<{ month: string; amountCents: string; purchaseCount: number }>;
  }>;
  pendingRequests: Array<{
    id: string;
    action: "CREATE" | "UPDATE" | "VOID";
    businessDate: string;
    sessionKey?: string;
    variantKey?: string;
    amountCents?: string | null;
    note?: string | null;
    createdAt: string;
    salesperson: { displayName: string };
    customer: { name: string };
    group: { name: string };
    specialTicketAmountCents?: string | null;
    regularPaymentMethod?: RegularPaymentMethod | null;
    regularWechatAmountCents?: string | null;
    regularDistributionAmountCents?: string | null;
    regularAlipayAmountCents?: string | null;
    purchase?: (RegularPaymentAmountFields & { amountCents: string; specialTicketAmountCents?: string | null; status: string; note?: string | null }) | null;
  }>;
};
type TrendRecordRow = {
  id: string;
  name: string;
  date: string;
  followerCount: number;
  activeCustomerCount: number;
  followRate: number;
  amountCents: string;
  salespersonId?: string;
  salespersonName?: string;
};
type SalesManagementRow = SalesManagement["rows"][number];
type PurchaseVoidScope = "REGULAR" | "SPECIAL";

function regularAmountCents(totalCents: string | number | bigint | undefined, specialCents: string | number | bigint | undefined) {
  const regular = BigInt(totalCents ?? 0) - BigInt(specialCents ?? 0);
  return regular > 0n ? regular : 0n;
}
function paymentMethodAmount(totals: Partial<Record<RegularPaymentMethod, string>> | undefined, method: RegularPaymentMethod) {
  return totals?.[method] ?? "0";
}

function paymentBreakdownText(purchase: RegularPaymentAmountFields & {
  amountCents?: string | number | bigint | null;
  specialTicketAmountCents?: string | number | bigint | null;
}) {
  const amounts = regularPaymentAmountsFromState(purchase);
  const entries = regularPaymentMethods.filter((method) => amounts[method] > 0n);
  if (entries.length === 1) return regularPaymentMethodLabels[entries[0]];
  return entries.map((method) => `${regularPaymentMethodLabels[method]} ${yuan(amounts[method])}`).join(" + ");
}

function purchaseVoidParts(purchase: { amountCents: string; specialTicketAmountCents?: string | null }) {
  const total = BigInt(purchase.amountCents);
  const special = BigInt(purchase.specialTicketAmountCents ?? "0");
  const regular = total > special ? total - special : 0n;
  return { regular, special };
}

function paymentInputCents(value: string) {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}

function emptyPaymentInputAmounts(): Record<RegularPaymentMethod, string> {
  return { WECHAT_TRANSFER: "", DISTRIBUTION_CODE: "", ALIPAY: "" };
}

const tabs = [
  ["overview", "总览", "⌂"],
  ["record", "入金", "+"],
  ["customers", "客户", "人"],
  ["trends", "走势", "↗"],
  ["payouts", "派奖", "¥"],
  ["settings", "设置", "⚙"],
] as const;

type TabId = (typeof tabs)[number][0];
type TrendFilterState = { days: string; groupId: string; customerId: string };
type CustomerFocusState = { customerId: string; groupId: string; salespersonId: string };
type TrendReturnState = {
  tab: TabId;
  label: string;
  trendFilter: TrendFilterState;
  scrollY: number;
  customerFocus?: CustomerFocusState;
};

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function yesterday() {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function yuan(cents: string | number | bigint | null | undefined) {
  return `¥${(Number(cents ?? 0) / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateOnly(value: string) {
  return value.slice(0, 10);
}

function dateTime(value?: string) {
  if (!value) return "-";
  return new Date(value).toLocaleString("zh-CN", {
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function doubleConfirm(first: string, second = "请再次确认。这个操作执行后不能直接撤销。") {
  return window.confirm(first) && window.confirm(second);
}

function planResultText(result?: Plan["result"]) {
  if (result === "HIT") return "红";
  if (result === "MISS") return "黑";
  return "待定";
}

function monthTitle(monthKey: string) {
  const [year, month] = monthKey.split("-");
  return `${year}年${Number(month)}月`;
}

function shortDate(value: string) {
  const [, month, day] = dateOnly(value).split("-");
  return `${Number(month)}.${Number(day)}`;
}

function percentText(value: number) {
  return Number.isInteger(value) ? `${value.toFixed(0)}%` : `${value.toFixed(1)}%`;
}

function issueText(type: RiskIssue["type"]) {
  if (type === "FOLLOW_RATE") return "跟单率下降";
  if (type === "AMOUNT") return "金额偏低";
  return "未跟单";
}

function riskAlertIssues(alert: RiskAlert): RiskIssue[] {
  return alert.issues?.length
    ? alert.issues
    : [{
      key: alert.key,
      type: alert.type === "COMBINED" ? "AMOUNT" : alert.type,
      reason: alert.reason,
      currentFollowRate: alert.currentFollowRate,
      baselineFollowRate: alert.baselineFollowRate,
      groupFollowRate: alert.groupFollowRate,
      groupBaselineFollowRate: alert.groupBaselineFollowRate,
      groupFollowerCount: alert.groupFollowerCount,
      groupActiveCustomerCount: alert.groupActiveCustomerCount,
      groupTotalCustomerCount: alert.groupTotalCustomerCount,
      groupCoverageRate: alert.groupCoverageRate,
      groupAmountCents: alert.groupAmountCents,
      actualAmountCents: alert.actualAmountCents,
      expectedAmountCents: alert.expectedAmountCents,
      blackStreak: alert.blackStreak,
      isThousandCustomer: alert.isThousandCustomer,
      thousandCustomerReason: alert.thousandCustomerReason,
    }];
}

function issueGapCents(issue: RiskIssue) {
  if (!issue.expectedAmountCents) return 0n;
  const gap = BigInt(issue.expectedAmountCents) - BigInt(issue.actualAmountCents ?? "0");
  return gap > 0n ? gap : 0n;
}

function alertGapCents(alert: RiskAlert) {
  return riskAlertIssues(alert).reduce((sum, issue) => sum + issueGapCents(issue), 0n);
}

function alertHasThousandCustomer(alert: RiskAlert) {
  return Boolean(alert.isThousandCustomer || riskAlertIssues(alert).some((issue) => issue.isThousandCustomer));
}

type SalesRiskGroup = {
  id: string;
  name: string;
  alerts: RiskAlert[];
  groupAlerts: RiskAlert[];
  customerAlerts: RiskAlert[];
  customerCount: number;
  totalGapCents: bigint;
  maxBlackStreak: number;
  groupFollowRate?: number;
  groupBaselineFollowRate?: number;
  groupFollowerCount?: number;
  groupActiveCustomerCount?: number;
  groupTotalCustomerCount?: number;
  groupCoverageRate?: number;
  groupAmountCents?: string;
};

type AdminRiskSalesperson = {
  id: string;
  name: string;
  alerts: RiskAlert[];
  salesAlerts: RiskAlert[];
  groups: SalesRiskGroup[];
  totalGapCents: bigint;
  groupFollowRate?: number;
  groupBaselineFollowRate?: number;
  groupFollowerCount: number;
  groupActiveCustomerCount: number;
  groupTotalCustomerCount: number;
  groupCoverageRate?: number;
  groupAmountCents: string;
};

function buildSalesRiskGroups(alerts: RiskAlert[]) {
  const map = new Map<string, SalesRiskGroup>();
  for (const alert of alerts.filter((item) => !item.handledAt && (item.scope === "GROUP" || item.scope === "CUSTOMER"))) {
    const id = alert.groupId ?? `ungrouped-${alert.key}`;
    const entry = map.get(id) ?? {
      id,
      name: alert.groupName ?? "未分组客户",
      alerts: [],
      groupAlerts: [],
      customerAlerts: [],
      customerCount: 0,
      totalGapCents: 0n,
      maxBlackStreak: 0,
      groupFollowRate: alert.groupFollowRate,
      groupBaselineFollowRate: alert.groupBaselineFollowRate,
      groupFollowerCount: alert.groupFollowerCount,
      groupActiveCustomerCount: alert.groupActiveCustomerCount,
      groupTotalCustomerCount: alert.groupTotalCustomerCount,
      groupCoverageRate: alert.groupCoverageRate,
      groupAmountCents: alert.groupAmountCents,
    };
    entry.alerts.push(alert);
    if (alert.scope === "CUSTOMER") entry.customerAlerts.push(alert);
    else entry.groupAlerts.push(alert);
    entry.totalGapCents += alertGapCents(alert);
    entry.maxBlackStreak = Math.max(entry.maxBlackStreak, ...riskAlertIssues(alert).map((issue) => issue.blackStreak ?? 0));
    map.set(id, entry);
  }
  return [...map.values()]
    .map((entry) => ({
      ...entry,
      customerCount: new Set(entry.customerAlerts.map((alert) => alert.customerId ?? alert.key)).size,
    }))
    .sort((a, b) =>
      Number(b.alerts.some(alertHasThousandCustomer)) - Number(a.alerts.some(alertHasThousandCustomer)) ||
      Number(b.totalGapCents - a.totalGapCents) ||
      b.alerts.length - a.alerts.length ||
      a.name.localeCompare(b.name, "zh-CN"));
}

type RiskGroupMetricCarrier = {
  groupFollowerCount?: number;
  groupActiveCustomerCount?: number;
  groupTotalCustomerCount?: number;
  groupBaselineFollowRate?: number;
  groupAmountCents?: string;
};

function aggregateRiskGroupMetrics(groups: RiskGroupMetricCarrier[]) {
  const followerCount = groups.reduce((sum, group) => sum + (group.groupFollowerCount ?? 0), 0);
  const activeCustomerCount = groups.reduce((sum, group) => sum + (group.groupActiveCustomerCount ?? 0), 0);
  const totalCustomerCount = groups.reduce((sum, group) => sum + (group.groupTotalCustomerCount ?? 0), 0);
  const amountCents = groups.reduce((sum, group) => sum + BigInt(group.groupAmountCents ?? "0"), 0n);
  const baselineWeight = groups.reduce((sum, group) => sum + ((group.groupBaselineFollowRate ?? 0) * (group.groupActiveCustomerCount ?? 0)), 0);
  return {
    groupFollowRate: activeCustomerCount ? Number(((followerCount / activeCustomerCount) * 100).toFixed(2)) : undefined,
    groupBaselineFollowRate: activeCustomerCount ? Number((baselineWeight / activeCustomerCount).toFixed(2)) : undefined,
    groupFollowerCount: followerCount,
    groupActiveCustomerCount: activeCustomerCount,
    groupTotalCustomerCount: totalCustomerCount,
    groupCoverageRate: totalCustomerCount ? Number(((followerCount / totalCustomerCount) * 100).toFixed(2)) : undefined,
    groupAmountCents: amountCents.toString(),
  };
}

function buildAdminRiskSalespeople(alerts: RiskAlert[], groupStats: RiskGroupStat[]) {
  type Draft = {
    id: string;
    name: string;
    alerts: RiskAlert[];
    salesAlerts: RiskAlert[];
    groupMap: Map<string, SalesRiskGroup>;
    totalGapCents: bigint;
  };
  const groupStatsBySalesperson = new Map<string, RiskGroupStat[]>();
  for (const group of groupStats) {
    const rows = groupStatsBySalesperson.get(group.salespersonId);
    if (rows) rows.push(group);
    else groupStatsBySalesperson.set(group.salespersonId, [group]);
  }
  const map = new Map<string, Draft>();
  for (const alert of alerts.filter((item) => !item.handledAt)) {
    const salesperson = map.get(alert.salespersonId) ?? {
      id: alert.salespersonId,
      name: alert.salespersonName,
      alerts: [],
      salesAlerts: [],
      groupMap: new Map<string, SalesRiskGroup>(),
      totalGapCents: 0n,
    };
    salesperson.alerts.push(alert);
    salesperson.totalGapCents += alertGapCents(alert);
    if (alert.scope === "SALESPERSON") {
      salesperson.salesAlerts.push(alert);
    }
    if (alert.scope === "GROUP" || alert.scope === "CUSTOMER") {
      const groupId = alert.groupId ?? `ungrouped-${alert.key}`;
      const group = salesperson.groupMap.get(groupId) ?? {
        id: groupId,
        name: alert.groupName ?? "未分组客户",
        alerts: [],
        groupAlerts: [],
        customerAlerts: [],
        customerCount: 0,
        totalGapCents: 0n,
        maxBlackStreak: 0,
        groupFollowRate: alert.groupFollowRate,
        groupBaselineFollowRate: alert.groupBaselineFollowRate,
        groupFollowerCount: alert.groupFollowerCount,
        groupActiveCustomerCount: alert.groupActiveCustomerCount,
        groupTotalCustomerCount: alert.groupTotalCustomerCount,
        groupCoverageRate: alert.groupCoverageRate,
        groupAmountCents: alert.groupAmountCents,
      };
      group.alerts.push(alert);
      if (alert.scope === "CUSTOMER") group.customerAlerts.push(alert);
      else group.groupAlerts.push(alert);
      group.totalGapCents += alertGapCents(alert);
      group.maxBlackStreak = Math.max(group.maxBlackStreak, ...riskAlertIssues(alert).map((issue) => issue.blackStreak ?? 0));
      salesperson.groupMap.set(groupId, group);
    }
    map.set(alert.salespersonId, salesperson);
  }
  return [...map.values()]
    .map((draft): AdminRiskSalesperson => {
      const groups = [...draft.groupMap.values()]
        .map((group) => ({
          ...group,
          customerCount: new Set(group.customerAlerts.map((alert) => alert.customerId ?? alert.key)).size,
        }))
        .sort((a, b) =>
          Number(b.alerts.some(alertHasThousandCustomer)) - Number(a.alerts.some(alertHasThousandCustomer)) ||
          Number(b.totalGapCents - a.totalGapCents) ||
          b.alerts.length - a.alerts.length ||
          a.name.localeCompare(b.name, "zh-CN"));
      const metricGroups = groupStatsBySalesperson.get(draft.id) ?? [];
      return {
        id: draft.id,
        name: draft.name,
        alerts: draft.alerts,
        salesAlerts: draft.salesAlerts,
        groups,
        totalGapCents: draft.totalGapCents,
        ...aggregateRiskGroupMetrics(metricGroups.length ? metricGroups : groups),
      };
    })
    .sort((a, b) =>
      Number(b.alerts.some(alertHasThousandCustomer)) - Number(a.alerts.some(alertHasThousandCustomer)) ||
      Number(b.totalGapCents - a.totalGapCents) ||
      b.alerts.length - a.alerts.length ||
      a.name.localeCompare(b.name, "zh-CN"));
}

function riskPercent(value?: number) {
  return value === undefined ? "-" : percentText(value);
}

function riskDayLabel(riskSummary: RiskSummary | null) {
  return riskSummary?.dayLabel ?? (riskSummary?.phase === "YESTERDAY_RECAP" ? "昨日" : "今日");
}

function riskFollowLabel(riskSummary: RiskSummary | null) {
  return `${riskDayLabel(riskSummary)}跟单率`;
}

function riskReviewDate(riskSummary: RiskSummary | null) {
  return riskSummary?.reviewDateLabel ?? riskSummary?.settlementDate ?? "-";
}

function trendActualDateLabel(point?: TrendPoint | null) {
  if (!point) return "今日";
  const date = dateOnly(point.date);
  if (date === today()) return "今日";
  if (date === yesterday()) return "昨日";
  return date;
}

function streakBucketLabel(bucket: string) {
  const [type, value] = bucket.split("_");
  const streak = Number(value);
  const prefix = type === "RED" ? "红" : "黑";
  if (!Number.isFinite(streak) || streak <= 0) return bucket;
  return `${prefix} ${streak}${streak >= 3 ? "连" : ""}`;
}

function streakBucketSortValue(bucket: string) {
  const [type, value] = bucket.split("_");
  const streak = Number(value);
  const typeRank = type === "RED" ? 0 : type === "BLACK" ? 1 : 2;
  return typeRank * 1000 + (Number.isFinite(streak) ? streak : 999);
}

function pointDiffText(actual: number, reference: number) {
  const diff = Number((actual - reference).toFixed(2));
  if (Math.abs(diff) < 0.01) return "持平";
  return `${diff > 0 ? "高" : "低"} ${percentText(Math.abs(diff))}个百分点`;
}

function resultText(point: Pick<TrendPoint, "result" | "streak">) {
  if (point.result === "HIT") return `红 ${point.streak}连`;
  if (point.result === "MISS") return `黑 ${point.streak}连`;
  if (point.result === "PENDING") return "待定";
  return "未设置";
}

function recordResultText(point: Pick<TrendPoint, "result" | "streak" | "resultLabel" | "planSessions">) {
  if (point.planSessions?.length && point.resultLabel) {
    if (point.resultLabel === "待") return "待定";
    if (point.resultLabel !== "未设置") return point.resultLabel;
  }
  return resultText(point);
}

function recordResultDotClass(point: Pick<TrendPoint, "result" | "resultLabel" | "planSessions">) {
  if (point.planSessions?.length && point.resultLabel) {
    const hasHit = point.resultLabel.includes("红");
    const hasMiss = point.resultLabel.includes("黑");
    if (hasHit && hasMiss) return "mixed";
    if (hasHit) return "hit";
    if (hasMiss) return "miss";
  }
  return point.result.toLowerCase();
}

function recordResultTitle(point: Pick<TrendPoint, "result" | "streak" | "resultLabel" | "planSessions">) {
  if (!point.planSessions?.length) return resultText(point);
  return point.planSessions
    .map((session) => `${session.sessionName} ${session.result === "HIT" ? "红" : session.result === "MISS" ? "黑" : "待定"}`)
    .join(" · ");
}

function followCountText(point: Pick<TrendPoint, "followerCount" | "activeCustomerCount">) {
  return `${point.followerCount}/${point.activeCustomerCount}活跃`;
}

function trendRecordsPath(date: string, level: "sales" | "groups", salespersonId = "") {
  const params = new URLSearchParams({ date, level });
  if (salespersonId) params.set("salespersonId", salespersonId);
  return `/api/analytics/records?${params.toString()}`;
}

function RiskIssueLine({ alert, dayLabel }: { alert: RiskAlert; dayLabel: string }) {
  const issues = riskAlertIssues(alert);
  return (
    <div className="risk-detail-lines">
      {issues.map((issue) => (
        <span key={issue.key}>
          <b>{issueText(issue.type)}</b>
          {issue.isThousandCustomer && <em className="thousand-customer-badge">千元客户</em>}
          {issue.actualAmountCents !== undefined && issue.expectedAmountCents
            ? <>{dayLabel} {yuan(issue.actualAmountCents)} / 预期 {yuan(issue.expectedAmountCents)} / 缺口 {yuan(issueGapCents(issue))}</>
            : issue.reason}
        </span>
      ))}
    </div>
  );
}

function StreakImpactPanel({
  trends,
  impacts,
  currentActual,
}: {
  trends: TrendPoint[];
  impacts: ReturnType<typeof buildStreakImpact>;
  currentActual?: TrendPoint | null;
}) {
  const currentBucket = currentStreakBucket(trends);
  const historicalAverage = averageTrendFollowRate(trends);
  const impactMap = new Map(impacts.map((impact) => [impact.bucket, impact]));
  const currentImpact = currentBucket
    ? impactMap.get(currentBucket) ?? { bucket: currentBucket, samples: 0, nextDayFollowRate: 0 }
    : null;
  const otherImpacts = impacts
    .filter((impact) => impact.bucket !== currentBucket)
    .sort((a, b) => streakBucketSortValue(a.bucket) - streakBucketSortValue(b.bucket));
  const actualAvailable = Boolean(currentActual);
  const actualDateLabel = trendActualDateLabel(currentActual);

  return (
    <section className="panel">
      <div className="panel-head">
        <div><span className="eyebrow">历史关联</span><h2>连红/连黑对跟单影响</h2></div>
        <small className="muted">全部历史样本 · 当前参考按已结算红黑自动判断</small>
      </div>
      <div className="impact-stack">
        {currentImpact ? (
          <article className={`impact-card current ${currentImpact.bucket.startsWith("RED") ? "red" : "black"}`}>
            <span>{streakBucketLabel(currentImpact.bucket)} · 当前参考 · {currentImpact.samples}次样本</span>
            {currentImpact.samples > 0 ? (
              <>
                <small>
                  同类次日均值 {riskPercent(currentImpact.nextDayFollowRate)} · 历史平均值 {riskPercent(historicalAverage)} ·
                  {actualDateLabel}同类型跟单率 {actualAvailable ? riskPercent(currentActual?.followRate) : "待产生"}
                </small>
                {actualAvailable ? (
                  <small>
                    {actualDateLabel}比同类{pointDiffText(currentActual!.followRate, currentImpact.nextDayFollowRate)} ·
                    比历史{pointDiffText(currentActual!.followRate, historicalAverage)}
                  </small>
                ) : <small>随着当天客户入金变化，这里会自动更新同类型跟单率。</small>}
              </>
            ) : (
              <small>
                暂无同类样本 · 历史平均值 {riskPercent(historicalAverage)} ·
                {actualDateLabel}同类型跟单率 {actualAvailable ? riskPercent(currentActual?.followRate) : "待产生"}
              </small>
            )}
            {currentImpact.samples > 0 && currentImpact.samples < 5 && <em className="impact-note">样本较少，仅参考</em>}
          </article>
        ) : (
          <article className="impact-card current">
            <span>暂无当前参考</span>
            <small>请先在方案中录入已结算红黑结果。</small>
          </article>
        )}
        {otherImpacts.length > 0 && (
          <details className="impact-more">
            <summary>查看其他红黑类型 {otherImpacts.length} 项</summary>
            <div className="impact-more-list">
              {otherImpacts.map((impact) => (
                <div key={impact.bucket} className={`impact-row ${impact.bucket.startsWith("RED") ? "red" : "black"}`}>
                  <span>{streakBucketLabel(impact.bucket)} · {impact.samples}次样本</span>
                  <strong>同类次日均值 {riskPercent(impact.nextDayFollowRate)}</strong>
                  {impact.samples < 5 && <em className="impact-note">样本较少，仅参考</em>}
                </div>
              ))}
            </div>
          </details>
        )}
        {!currentImpact && !otherImpacts.length && <p className="muted">数据积累后将自动生成连红、连黑影响对比。</p>}
      </div>
    </section>
  );
}
function TrendRecordsPanel({ records, userRole, portal }: { records: TrendPoint[]; userRole: PortalUser["role"]; portal: string }) {
  const [openDates, setOpenDates] = useState<Set<string>>(() => new Set());
  const [openSalespeople, setOpenSalespeople] = useState<Set<string>>(() => new Set());
  const [breakdowns, setBreakdowns] = useState<Record<string, TrendRecordRow[]>>({});
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(() => new Set());
  const isAdmin = userRole !== "SALESPERSON";

  async function loadBreakdown(key: string, endpoint: string) {
    if (breakdowns[key] || loadingKeys.has(key)) return;
    setLoadingKeys((current) => new Set(current).add(key));
    try {
      const rows = await portalFetch<TrendRecordRow[]>(portal, endpoint);
      setBreakdowns((current) => ({ ...current, [key]: rows }));
    } finally {
      setLoadingKeys((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  function toggleDate(date: string, open: boolean) {
    setOpenDates((current) => {
      const next = new Set(current);
      if (open) next.add(date);
      else next.delete(date);
      return next;
    });
    if (open) void loadBreakdown(`${date}:sales`, trendRecordsPath(date, isAdmin ? "sales" : "groups"));
  }

  function toggleSalesperson(date: string, salespersonId: string, open: boolean) {
    const key = `${date}:groups:${salespersonId}`;
    setOpenSalespeople((current) => {
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
    if (open) void loadBreakdown(key, trendRecordsPath(date, "groups", salespersonId));
  }

  const ordered = records.slice().reverse();

  return (
    <section className="panel trend-records-panel">
      <div className="panel-head">
        <div><span className="eyebrow">历史记录</span><h2>{isAdmin ? "公司总记录" : "总记录"}</h2></div>
        <small className="muted">日期默认收起，展开后查看明细</small>
      </div>
      <div className="trend-record-table">
        <div className="trend-record-grid header"><span>日期</span><span>结果</span><span>跟单率</span><span>跟单人数</span><span>总额</span></div>
        {ordered.map((point) => {
          const dateOpen = openDates.has(point.date);
          const dateKey = `${point.date}:sales`;
          const dateRows = breakdowns[dateKey] ?? [];
          return (
            <details
              className="trend-record-row"
              key={point.date}
              open={dateOpen}
              onToggle={(event) => toggleDate(point.date, event.currentTarget.open)}
            >
              <summary className="trend-record-grid">
                <span>{point.date}</span>
                <span title={recordResultTitle(point)}><b className={`dot ${recordResultDotClass(point)}`} />{recordResultText(point)}</span>
                <span>{riskPercent(point.followRate)}</span>
                <span>{followCountText(point)}</span>
                <span>{yuan(point.amountCents)}</span>
              </summary>
              {dateOpen && (
                <div className="trend-record-detail">
                  {loadingKeys.has(dateKey) && <p className="muted compact-note">明细加载中...</p>}
                  {!loadingKeys.has(dateKey) && !dateRows.length && <p className="muted compact-note">该日期暂无明细。</p>}
                  {!isAdmin && dateRows.map((row) => (
                    <div className="trend-record-grid child" key={row.id}>
                      <span>{row.name}</span>
                      <span>-</span>
                      <span>{riskPercent(row.followRate)}</span>
                      <span>{row.followerCount}/{row.activeCustomerCount}活跃</span>
                      <span>{yuan(row.amountCents)}</span>
                    </div>
                  ))}
                  {isAdmin && dateRows.map((row) => {
                    const salesKey = `${point.date}:groups:${row.id}`;
                    const salesOpen = openSalespeople.has(salesKey);
                    const groupRows = breakdowns[salesKey] ?? [];
                    return (
                      <details
                        className="trend-record-sales"
                        key={row.id}
                        open={salesOpen}
                        onToggle={(event) => {
                          event.stopPropagation();
                          toggleSalesperson(point.date, row.id, event.currentTarget.open);
                        }}
                      >
                        <summary className="trend-record-grid child">
                          <span>{row.name}</span>
                          <span>-</span>
                          <span>{riskPercent(row.followRate)}</span>
                          <span>{row.followerCount}/{row.activeCustomerCount}活跃</span>
                          <span>{yuan(row.amountCents)}</span>
                        </summary>
                        {salesOpen && (
                          <div className="trend-record-detail nested">
                            {loadingKeys.has(salesKey) && <p className="muted compact-note">群明细加载中...</p>}
                            {!loadingKeys.has(salesKey) && !groupRows.length && <p className="muted compact-note">该销售暂无群明细。</p>}
                            {groupRows.map((group) => (
                              <div className="trend-record-grid child group" key={group.id}>
                                <span>{group.name}</span>
                                <span>-</span>
                                <span>{riskPercent(group.followRate)}</span>
                                <span>{group.followerCount}/{group.activeCustomerCount}活跃</span>
                                <span>{yuan(group.amountCents)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </details>
                    );
                  })}
                </div>
              )}
            </details>
          );
        })}
      </div>
    </section>
  );
}

function SalesRiskPanel({
  riskSummary,
  alerts,
  onHandle,
}: {
  riskSummary: RiskSummary | null;
  alerts: RiskAlert[];
  onHandle: (alerts: RiskAlert[], success: string) => void;
}) {
  const pendingAlerts = alerts.filter((alert) => !alert.handledAt);
  const handledAlerts = alerts.filter((alert) => alert.handledAt);
  const groups = useMemo(() => buildSalesRiskGroups(alerts), [alerts]);
  const totalGap = groups.reduce((sum, group) => sum + group.totalGapCents, 0n);
  const dayLabel = riskDayLabel(riskSummary);
  const followLabel = riskFollowLabel(riskSummary);

  return (
    <div className="risk-dashboard">
      <div className="risk-dashboard-head">
        <div>
          <strong>异常提示</strong>
        </div>
        <div className="risk-summary-strip">
          <span>复盘日期 <b>{riskReviewDate(riskSummary)}</b></span>
          <span className="risk-chip-danger">待处理 <b>{pendingAlerts.length}</b></span>
          <span>涉及 <b>{groups.length}</b> 个群</span>
          <span className="risk-chip-danger">预计缺口 <b>{yuan(totalGap)}</b></span>
        </div>
      </div>

      {groups.length > 0 && (
        <section className="risk-section">
          <div className="risk-follow-list">
            {groups.map((group) => (
              <details className="risk-follow-group" key={group.id}>
                <summary>
                  <div className="risk-follow-summary">
                    <span>{group.name}</span>
                    <small>
                      {followLabel} {riskPercent(group.groupFollowRate)} · 跟单 {group.groupFollowerCount ?? 0}/{group.groupActiveCustomerCount ?? 0}活跃 ·
                      覆盖 {riskPercent(group.groupCoverageRate)}（{group.groupFollowerCount ?? 0}/{group.groupTotalCustomerCount ?? 0}有效） ·
                      近7日跟单率均值 {riskPercent(group.groupBaselineFollowRate)}
                    </small>
                  </div>
                  <small className="risk-follow-total">{dayLabel} {yuan(group.groupAmountCents)} · 异常 {group.alerts.length}条 · 缺口 {yuan(group.totalGapCents)}</small>
                </summary>
                <div className="risk-follow-body">
                  <div className="risk-subblock">
                    <div className="risk-subblock-head">
                      <b>客户待跟进</b>
                      <button className="button small ghost" type="button" onClick={() => onHandle(group.alerts, "该群异常已处理")}>处理</button>
                    </div>
                    {group.customerAlerts.length > 0 ? group.customerAlerts.map((alert) => (
                        <div className="sales-risk-row" key={alert.key}>
                          <strong>{alert.customerName ?? "客户"}</strong>
                          <RiskIssueLine alert={alert} dayLabel={dayLabel} />
                          <button className="button tiny ghost" type="button" onClick={() => onHandle([alert], "风险已处理")}>处理</button>
                        </div>
                      )) : <p className="muted compact-note">暂无客户明细，群级异常已汇总在右上角。</p>}
                  </div>
                </div>
              </details>
            ))}
          </div>
        </section>
      )}

      {handledAlerts.length > 0 && (
        <details className="risk-handled">
          <summary>已处理 {handledAlerts.length} 条</summary>
          <div className="risk-handled-list">
            {handledAlerts.map((alert) => <span key={alert.key}>{alert.reason}</span>)}
          </div>
        </details>
      )}
    </div>
  );
}

function AdminRiskPanel({
  riskSummary,
  alerts,
  onHandle,
}: {
  riskSummary: RiskSummary | null;
  alerts: RiskAlert[];
  onHandle: (alerts: RiskAlert[], success: string) => void;
}) {
  const [openSalespeople, setOpenSalespeople] = useState<Set<string>>(() => new Set());
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const pendingAlerts = alerts.filter((alert) => !alert.handledAt);
  const handledAlerts = alerts.filter((alert) => alert.handledAt);
  const groupStats = riskSummary?.groupStats ?? [];
  const salespeople = useMemo(() => buildAdminRiskSalespeople(alerts, groupStats), [alerts, groupStats]);
  const allGroups = salespeople.flatMap((salesperson) => salesperson.groups);
  const companyMetrics = aggregateRiskGroupMetrics(groupStats.length ? groupStats : allGroups);
  const totalGap = salespeople.reduce((sum, salesperson) => sum + salesperson.totalGapCents, 0n);
  const groupCount = new Set(allGroups.map((group) => group.id)).size;
  const dayLabel = riskDayLabel(riskSummary);
  const followLabel = riskFollowLabel(riskSummary);

  function toggle(setter: Dispatch<SetStateAction<Set<string>>>, id: string, open: boolean) {
    setter((current) => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <div className="risk-dashboard admin-risk-dashboard">
      <div className="risk-dashboard-head">
        <div>
          <strong>异常提示</strong>
        </div>
        <div className="risk-summary-strip">
          <span>复盘日期 <b>{riskReviewDate(riskSummary)}</b></span>
          <span>公司{followLabel} <b>{riskPercent(companyMetrics.groupFollowRate)}</b></span>
          <span>跟单 <b>{companyMetrics.groupFollowerCount}/{companyMetrics.groupActiveCustomerCount}</b> 活跃</span>
          <span>覆盖 <b>{riskPercent(companyMetrics.groupCoverageRate)}</b></span>
          <span className="risk-chip-danger">待处理 <b>{pendingAlerts.length}</b></span>
          <span>涉及 <b>{salespeople.length}</b> 销售 / <b>{groupCount}</b> 群</span>
          <span className="risk-chip-danger">预计缺口 <b>{yuan(totalGap)}</b></span>
        </div>
      </div>

      <div className="admin-risk-list">
        {salespeople.map((salesperson) => {
          const salespersonOpen = openSalespeople.has(salesperson.id);
          return (
            <details
              className="admin-risk-sales"
              key={salesperson.id}
              open={salespersonOpen}
              onToggle={(event) => toggle(setOpenSalespeople, salesperson.id, event.currentTarget.open)}
            >
              <summary>
                <div className="admin-risk-summary">
                  <span>{salesperson.name}</span>
                  <small>
                    {followLabel} {riskPercent(salesperson.groupFollowRate)} · 跟单 {salesperson.groupFollowerCount}/{salesperson.groupActiveCustomerCount}活跃 ·
                    覆盖 {riskPercent(salesperson.groupCoverageRate)}（{salesperson.groupFollowerCount}/{salesperson.groupTotalCustomerCount}有效）
                  </small>
                </div>
                <small className="admin-risk-total">{salesperson.groups.length}群 · {salesperson.alerts.length}条异常 · 缺口 {yuan(salesperson.totalGapCents)}</small>
              </summary>
              {salespersonOpen && (
                <div className="admin-risk-groups">
                  <div className="risk-subblock-head">
                    <b>销售待处理</b>
                    <button className="button small ghost" type="button" onClick={() => onHandle(salesperson.alerts, "该销售异常已处理")}>处理</button>
                  </div>
                  {salesperson.groups.map((group) => {
                    const groupKey = `${salesperson.id}:${group.id}`;
                    const groupOpen = openGroups.has(groupKey);
                    return (
                      <details
                        className="admin-risk-group"
                        key={group.id}
                        open={groupOpen}
                        onToggle={(event) => {
                          event.stopPropagation();
                          toggle(setOpenGroups, groupKey, event.currentTarget.open);
                        }}
                      >
                        <summary>
                          <div className="admin-risk-summary">
                            <span>{group.name}</span>
                            <small>
                              {followLabel} {riskPercent(group.groupFollowRate)} · 跟单 {group.groupFollowerCount ?? 0}/{group.groupActiveCustomerCount ?? 0}活跃 ·
                              覆盖 {riskPercent(group.groupCoverageRate)}（{group.groupFollowerCount ?? 0}/{group.groupTotalCustomerCount ?? 0}有效） ·
                              近7日跟单率均值 {riskPercent(group.groupBaselineFollowRate)}
                            </small>
                          </div>
                          <small className="admin-risk-total">{dayLabel} {yuan(group.groupAmountCents)} · 异常 {group.alerts.length}条 · 缺口 {yuan(group.totalGapCents)}</small>
                        </summary>
                        {groupOpen && (
                          <div className="risk-follow-body">
                            <div className="risk-subblock">
                              <div className="risk-subblock-head">
                                <b>客户待跟进</b>
                                <button className="button small ghost" type="button" onClick={() => onHandle(group.alerts, "该群异常已处理")}>处理</button>
                              </div>
                              {group.customerAlerts.length > 0 ? group.customerAlerts.map((alert) => (
                                  <div className="sales-risk-row" key={alert.key}>
                                    <strong>{alert.customerName ?? "客户"}</strong>
                                    <RiskIssueLine alert={alert} dayLabel={dayLabel} />
                                    <button className="button tiny ghost" type="button" onClick={() => onHandle([alert], "风险已处理")}>处理</button>
                                  </div>
                                )) : <p className="muted compact-note">暂无客户明细，群级异常已汇总在右上角。</p>}
                            </div>
                          </div>
                        )}
                      </details>
                    );
                  })}
                </div>
              )}
            </details>
          );
        })}
      </div>

      {handledAlerts.length > 0 && (
        <details className="risk-handled">
          <summary>已处理 {handledAlerts.length} 条</summary>
          <div className="risk-handled-list">
            {handledAlerts.map((alert) => <span key={alert.key}>{alert.reason}</span>)}
          </div>
        </details>
      )}
    </div>
  );
}

function aggregatePlanCardResult(plans: Plan[]) {
  if (!plans.length) return undefined;
  if (plans.some((plan) => plan.result === "PENDING")) return "PENDING" as const;
  if (plans.every((plan) => plan.result === "HIT")) return "HIT" as const;
  if (plans.every((plan) => plan.result === "MISS")) return "MISS" as const;
  return "PENDING" as const;
}

function planSessionTitle(plan: Plan) {
  return plan.sessionKey === "default" ? plan.title : `${plan.sessionName || plan.sessionKey}：${plan.title}`;
}

type PurchaseListRow = RegularPaymentAmountFields & {
  id: string;
  amountCents: string;
  specialTicketAmountCents?: string | null;
  sessionKey?: string;
  sessionName?: string;
  variantKey?: string;
  variantName?: string;
  note?: string | null;
  createdAt?: string;
  updatedAt?: string;
  businessDate: string;
  customer: { id: string; name: string; remarkName?: string | null };
  group: { id: string; name: string };
};

type PurchasePart<T extends PurchaseListRow = PurchaseListRow> = {
  key: string;
  purchase: T;
  scope: PurchaseVoidScope;
  label: string;
  amountCents: bigint;
  meta: string;
};

type CustomerPurchaseGroup<T extends PurchaseListRow = PurchaseListRow> = {
  customerId: string;
  customerName: string;
  groupName: string;
  purchases: T[];
  parts: PurchasePart<T>[];
  totalAmountCents: bigint;
  latestAt: number;
};

function purchaseSessionName(purchase: PurchaseListRow) {
  return purchase.sessionName || (purchase.sessionKey && purchase.sessionKey !== "default" ? purchase.sessionKey : "默认场次");
}

function purchaseVariantName(purchase: PurchaseListRow) {
  const name = purchase.variantName?.trim();
  if (name) return name;
  const key = purchase.variantKey || "A";
  return key === "A" ? "" : `${key}方案`;
}

function purchaseParts<T extends PurchaseListRow>(purchase: T): PurchasePart<T>[] {
  const { regular, special } = purchaseVoidParts(purchase);
  const sessionName = purchaseSessionName(purchase);
  const meta = [purchase.group.name, dateTime(purchase.updatedAt ?? purchase.createdAt ?? purchase.businessDate), purchase.note ? `备注：${purchase.note}` : null]
    .filter(Boolean).join(" · ");
  return [
    ...(regular > 0n ? [{
      key: `${purchase.id}:REGULAR`,
      purchase,
      scope: "REGULAR" as const,
      label: [sessionName, purchaseVariantName(purchase), "普通票单"].filter(Boolean).join(" · "),
      amountCents: regular,
      meta: [paymentBreakdownText(purchase), meta].filter(Boolean).join(" · "),
    }] : []),
    ...(special > 0n ? [{
      key: `${purchase.id}:SPECIAL`,
      purchase,
      scope: "SPECIAL" as const,
      label: `${sessionName} · 特殊票单`,
      amountCents: special,
      meta,
    }] : []),
  ];
}

function groupPurchasesByCustomer<T extends PurchaseListRow>(purchases: T[]): CustomerPurchaseGroup<T>[] {
  const groups = new Map<string, CustomerPurchaseGroup<T>>();
  for (const purchase of purchases) {
    const timestamp = new Date(purchase.updatedAt ?? purchase.createdAt ?? purchase.businessDate).valueOf();
    const current = groups.get(purchase.customer.id);
    const total = BigInt(purchase.amountCents);
    if (current) {
      current.purchases.push(purchase);
      current.parts.push(...purchaseParts(purchase));
      current.totalAmountCents += total;
      current.latestAt = Math.max(current.latestAt, timestamp);
    } else {
      groups.set(purchase.customer.id, {
        customerId: purchase.customer.id,
        customerName: purchase.customer.remarkName || purchase.customer.name,
        groupName: purchase.group.name,
        purchases: [purchase],
        parts: purchaseParts(purchase),
        totalAmountCents: total,
        latestAt: timestamp,
      });
    }
  }
  return [...groups.values()].sort((left, right) => right.latestAt - left.latestAt || left.customerName.localeCompare(right.customerName, "zh-CN"));
}

function CustomerPurchaseRows<T extends PurchaseListRow>({ groups, onVoid }: { groups: CustomerPurchaseGroup<T>[]; onVoid?: (group: CustomerPurchaseGroup<T>) => void }) {
  return groups.map((group) => (
    <div className="customer-purchase-row" key={group.customerId}>
      <div className="customer-purchase-main">
        <strong>{group.customerName}</strong>
        <span>{group.groupName}</span>
        <div className="purchase-part-lines">
          {group.parts.map((part) => (
            <span key={part.key}><em>{part.label}</em><b>{yuan(part.amountCents)}</b>{part.meta && <small>{part.meta}</small>}</span>
          ))}
        </div>
      </div>
      <div className="row-actions"><b>{yuan(group.totalAmountCents)}</b>{onVoid && <button className="button small ghost" type="button" onClick={() => onVoid(group)}>作废</button>}</div>
    </div>
  ));
}

function planVariantText(plan: Plan, includeSession = false, showVariant = true) {
  const variantKey = plan.variantKey || "A";
  const variantName = plan.variantName?.trim();
  const variant = variantName ? `${variantKey}${variantName}` : variantKey === "A" ? "" : `${variantKey}方案`;
  return [includeSession ? plan.sessionName || "默认场次" : "", showVariant ? variant : ""].filter(Boolean).join(" · ");
}

function PlanSummaryCard({ label, plans, emptyTitle, emptyText }: { label: string; plans?: Plan[]; emptyTitle: string; emptyText: string }) {
  const rows = [...(plans ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.variantKey || "A").localeCompare(b.variantKey || "A"));
  const mainPlan = rows[0];
  const sessionCount = new Set(rows.map((row) => row.sessionKey)).size;
  const variantsPerSession = new Map<string, number>();
  for (const row of rows) variantsPerSession.set(row.sessionKey, (variantsPerSession.get(row.sessionKey) ?? 0) + 1);
  const hasMultiVariantSession = [...variantsPerSession.values()].some((count) => count > 1);
  const displayPlanName = (plan: Plan, includeSession: boolean) => planVariantText(plan, includeSession, (variantsPerSession.get(plan.sessionKey) ?? 0) > 1);
  const cardResult = aggregatePlanCardResult(rows);
  const description = rows.length === 1
    ? `${planResultText(rows[0].result)} · 赔率 ${rows[0].odds ?? "未填"}`
    : rows.map((plan) => `${displayPlanName(plan, sessionCount > 1)} · ${plan.title} · ${planResultText(plan.result)} · 赔率 ${plan.odds ?? "未填"}`).join("；");
  const planNotes = rows
    .filter((plan) => plan.note?.trim())
    .map((plan) => ({
      id: plan.id,
      text: rows.length > 1 ? `${displayPlanName(plan, sessionCount > 1)}：${plan.note}` : plan.note!,
    }));
  return (
    <div className="hero-card">
      <div>
        <span className="eyebrow">{label}</span>
        <h1>{mainPlan ? rows.length > 1 ? sessionCount === 1 ? mainPlan.sessionName || mainPlan.sessionKey : hasMultiVariantSession ? `${sessionCount}个场次 · ${rows.length}个方案` : `${sessionCount}个场次` : planSessionTitle(mainPlan) : emptyTitle}</h1>
        <p>{rows.length ? description : emptyText}</p>
        {planNotes.length > 0 && (
          <div className="plan-card-notes" aria-label={`${label}备注`}>
            {planNotes.map((note) => <small key={note.id}>{note.text}</small>)}
          </div>
        )}
      </div>
      {rows.length > 1 ? (
        <div className="session-result-list" aria-label={`${label}各场次结果`}>
          {rows.map((plan) => (
            <span className={`session-result-pill ${plan.result.toLowerCase()}`} key={plan.id}>
              <em>{displayPlanName(plan, sessionCount > 1)}</em>
              <b>{planResultText(plan.result)}</b>
            </span>
          ))}
        </div>
      ) : (
        <span className={`result-badge ${cardResult?.toLowerCase() ?? "pending"}`}>{planResultText(cardResult)}</span>
      )}
    </div>
  );
}

type PlanMonthGroup = {
  monthKey: string;
  plans: Plan[];
  hitCount: number;
  missCount: number;
  hitRate: number | null;
};

function buildPlanMonthGroups(plans: Plan[]): PlanMonthGroup[] {
  const map = new Map<string, Plan[]>();
  for (const plan of [...plans].sort((a, b) => dateOnly(String(a.businessDate)).localeCompare(dateOnly(String(b.businessDate))) || a.sortOrder - b.sortOrder || (a.variantKey || "A").localeCompare(b.variantKey || "A"))) {
    const key = dateOnly(String(plan.businessDate)).slice(0, 7);
    const rows = map.get(key);
    if (rows) rows.push(plan);
    else map.set(key, [plan]);
  }
  return [...map.entries()]
    .map(([monthKey, monthPlans]) => {
      const hitCount = monthPlans.filter((plan) => plan.result === "HIT").length;
      const missCount = monthPlans.filter((plan) => plan.result === "MISS").length;
      const settledCount = hitCount + missCount;
      return {
        monthKey,
        plans: monthPlans,
        hitCount,
        missCount,
        hitRate: settledCount ? (hitCount / settledCount) * 100 : null,
      };
    })
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}

function planRecordResult(plan: Plan) {
  if (plan.result === "HIT") return "红";
  if (plan.result === "MISS") return "黑";
  return "待定";
}

function planFinalScoreText(plan: Plan) {
  if (plan.result === "PENDING") return "最终比分 待定";
  if (!plan.finalScore) return "最终比分 未补录";
  return `最终比分 ${plan.finalScore}`;
}

function PlanMonthRecord({ group, defaultOpen }: { group: PlanMonthGroup; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const variantsPerSession = new Map<string, number>();
  for (const plan of group.plans) {
    const key = `${dateOnly(String(plan.businessDate))}:${plan.sessionKey}`;
    variantsPerSession.set(key, (variantsPerSession.get(key) ?? 0) + 1);
  }
  return (
    <details className="plan-month-record" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span>{monthTitle(group.monthKey)} · 命中率 {group.hitRate === null ? "暂无" : percentText(group.hitRate)} · {group.plans.length}条</span>
        <small>红 {group.hitCount} / 黑 {group.missCount}</small>
      </summary>
      <div className="plan-record-table">
        <div className="plan-record-row header"><span>日期</span><span>推荐场次 / 方案</span><span>备注 / 最终比分</span><span>赔率</span><span>结果</span></div>
        {group.plans.map((plan) => {
          const key = `${dateOnly(String(plan.businessDate))}:${plan.sessionKey}`;
          const variantText = planVariantText(plan, false, (variantsPerSession.get(key) ?? 0) > 1);
          return (
            <div className={`plan-record-row ${plan.result.toLowerCase()}`} key={plan.id}>
              <span className="plan-record-date">{shortDate(String(plan.businessDate))}</span>
              <span className="plan-record-title"><b>{planSessionTitle(plan)}</b>{variantText && <em>{variantText}</em>}</span>
              <span className="plan-record-detail"><b>{plan.note || "未填写备注"}</b><em>{planFinalScoreText(plan)}</em></span>
              <span className="plan-record-odds">赔率 {plan.odds ?? "未填"}</span>
              <span className="plan-record-result">{planRecordResult(plan)}</span>
            </div>
          );
        })}
      </div>
    </details>
  );
}

function RedBlackPlanRecords({ plans }: { plans: Plan[] }) {
  const groups = useMemo(() => buildPlanMonthGroups(plans), [plans]);
  return (
    <section className="panel plan-records-panel">
      <div className="panel-head">
        <div><span className="eyebrow">方案战绩</span><h2>红黑方案记录</h2></div>
        <small className="muted">按月统计命中率，待定不计入概率</small>
      </div>
      <div className="plan-month-list">
        {groups.map((group) => <PlanMonthRecord key={group.monthKey} group={group} defaultOpen={false} />)}
        {!groups.length && <p className="muted">暂无方案记录。</p>}
      </div>
    </section>
  );
}

function analyticsPath(days: string, groupId = "", customerId = "", end = "", activeDays = "") {
  const params = new URLSearchParams({ days });
  if (end) params.set("end", end);
  if (activeDays) params.set("activeDays", activeDays);
  if (customerId) params.set("customerId", customerId);
  else if (groupId) params.set("groupId", groupId);
  return `/api/analytics?${params.toString()}`;
}

function analyticsHistoryPath(groupId = "", customerId = "", end = "", activeDays = "") {
  const params = new URLSearchParams({ history: "all" });
  if (end) params.set("end", end);
  if (activeDays) params.set("activeDays", activeDays);
  if (customerId) params.set("customerId", customerId);
  else if (groupId) params.set("groupId", groupId);
  return `/api/analytics?${params.toString()}`;
}

function isAdminLike(role: PortalUser["role"]) {
  return role !== "SALESPERSON";
}

function canManageAccounts(role: PortalUser["role"]) {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "SALES_ADMIN";
}

function canResetSalesManagement(role: PortalUser["role"]) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

function canApproveAdjustments(role: PortalUser["role"]) {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "SALES_ADMIN";
}

export function DashboardApp({ portal, user }: { portal: string; user: PortalUser }) {
  const [tab, setTab] = useState<TabId>("overview");
  const [groups, setGroups] = useState<Group[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [recordPlans, setRecordPlans] = useState<Plan[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [specialTicketPayouts, setSpecialTicketPayouts] = useState<SpecialTicketPayoutResponse | null>(null);
  const [overviewTrends, setOverviewTrends] = useState<TrendPoint[]>([]);
  const [analysisTrends, setAnalysisTrends] = useState<TrendPoint[]>([]);
  const [impactTrends, setImpactTrends] = useState<TrendPoint[]>([]);
  const [analysisCurrentTrend, setAnalysisCurrentTrend] = useState<TrendPoint | null>(null);
  const [riskSummary, setRiskSummary] = useState<RiskSummary | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [dailyClose, setDailyClose] = useState<DailyCloseView | null>(null);
  const [salesManagement, setSalesManagement] = useState<SalesManagement | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [recordDate, setRecordDate] = useState(today());
  const [managementDate, setManagementDate] = useState(today());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [trendGroupId, setTrendGroupId] = useState("");
  const [trendCustomerId, setTrendCustomerId] = useState("");
  const [trendDays, setTrendDays] = useState("30");
  const [trendReturn, setTrendReturn] = useState<TrendReturnState | null>(null);
  const [customersViewState, setCustomersViewState] = useState<CustomersViewState>({ search: "", showArchived: false });
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const refreshInFlight = useRef(false);
  const recordDateModeRef = useRef<"AUTO" | "MANUAL">("AUTO");
  const riskReviewEnd = riskSummary?.settlementDate ?? "";

  const load = useCallback(async <T,>(endpoint: string) => portalFetch<T>(portal, endpoint), [portal]);

  const applySummary = useCallback((data: DashboardSummary) => {
    setSummary(data);
    setPlans((current) => {
      const summaryDates = new Set([data.businessDate, yesterday()]);
      const otherPlans = current.filter((plan) => !summaryDates.has(dateOnly(plan.businessDate)));
      const summaryPlans = [
        ...(data.todayPlans ?? (data.todayPlan ? [data.todayPlan] : [])),
        ...(data.yesterdayPlans ?? (data.yesterdayPlan ? [data.yesterdayPlan] : [])),
      ];
      return [...summaryPlans, ...otherPlans];
    });
  }, []);

  const loadSummary = useCallback(async () => {
    const data = await load<DashboardSummary>("/api/dashboard-summary");
    applySummary(data);
    return data;
  }, [applySummary, load]);

  const loadOverview = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const [summaryData, overviewTrendData, riskData] = await Promise.all([
        load<DashboardSummary>("/api/dashboard-summary"),
        load<TrendPoint[]>(analyticsPath("30", "", "", "", "10")),
        load<RiskSummary>("/api/analytics/risk"),
      ]);
      applySummary(summaryData);
      setOverviewTrends(overviewTrendData);
      setRiskSummary(riskData);
    } catch (cause) {
      if (!silent) setError(cause instanceof Error ? cause.message : "数据加载失败");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [applySummary, load]);

  const loadTabData = useCallback(async (target: TabId, options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      if (target === "overview") {
        await loadOverview({ silent });
        return;
      }
      if (target === "record") {
        const closePath = recordDateModeRef.current === "AUTO"
          ? "/api/daily-close"
          : `/api/daily-close?date=${recordDate}`;
        const [groupData, customerData, closeData] = await Promise.all([
          load<Group[]>("/api/groups"),
          load<Customer[]>("/api/customers"),
          load<DailyCloseView>(closePath),
        ]);
        const effectiveDate = closeData.selectedDate;
        const [purchaseData, recordPlanData] = await Promise.all([
          load<Purchase[]>(`/api/purchases?from=${effectiveDate}&to=${effectiveDate}`),
          load<Plan[]>(`/api/plans?date=${effectiveDate}`),
        ]);
        setRecordDate(effectiveDate);
        setGroups(groupData); setCustomers(customerData); setPurchases(purchaseData); setRecordPlans(recordPlanData); setDailyClose(closeData);
      } else if (target === "customers") {
        const [groupData, customerData, accountData] = await Promise.all([
          load<Group[]>("/api/groups"),
          load<Customer[]>("/api/customers"),
          canManageAccounts(user.role) ? load<Account[]>("/api/users") : Promise.resolve([]),
        ]);
        setGroups(groupData); setCustomers(customerData); setAccounts(accountData);
      } else if (target === "trends") {
        const [groupData, customerData, planData, trendData, impactTrendData, currentTrendData] = await Promise.all([
          load<Group[]>("/api/groups"),
          load<Customer[]>("/api/customers"),
          load<Plan[]>("/api/plans"),
          load<TrendPoint[]>(analyticsPath(trendDays, trendGroupId, trendCustomerId, riskReviewEnd, "10")),
          load<TrendPoint[]>(analyticsHistoryPath(trendGroupId, trendCustomerId, riskReviewEnd, "10")),
          load<TrendPoint[]>(analyticsPath("7", trendGroupId, trendCustomerId, "", "10")),
        ]);
        setGroups(groupData); setCustomers(customerData); setPlans(planData); setAnalysisTrends(trendData); setImpactTrends(impactTrendData); setAnalysisCurrentTrend(currentTrendData.at(-1) ?? null);
      } else if (target === "payouts") {
        if (user.role === "SALESPERSON") {
          const [payoutData, specialTicketData] = await Promise.all([
            load<Payout[]>("/api/payouts"),
            load<SpecialTicketPayoutResponse>("/api/special-ticket-payouts"),
          ]);
          setPayouts(payoutData);
          setSpecialTicketPayouts(specialTicketData);
        } else {
          const [managementData, specialTicketData] = await Promise.all([
            load<SalesManagement>(`/api/sales-management?date=${managementDate}`),
            load<SpecialTicketPayoutResponse>("/api/special-ticket-payouts"),
          ]);
          setSalesManagement(managementData);
          setSpecialTicketPayouts(specialTicketData);
        }
      } else if (target === "settings") {
        const [planData, settingData, accountData] = await Promise.all([
          load<Plan[]>("/api/plans"),
          load<SettingsData>("/api/settings"),
          canManageAccounts(user.role) ? load<Account[]>("/api/users") : Promise.resolve([]),
        ]);
        setPlans(planData); setSettings(settingData); setAccounts(accountData);
      }
    } catch (cause) {
      if (!silent) setError(cause instanceof Error ? cause.message : "数据加载失败");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [load, loadOverview, managementDate, recordDate, riskReviewEnd, trendCustomerId, trendDays, trendGroupId, user.role]);

  const refreshFromServer = useCallback(async (options?: { silent?: boolean }) => {
    if (!navigator.onLine || refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      await loadTabData(tab, { silent: options?.silent ?? true });
      if (tab !== "overview") await loadSummary();
    } finally {
      refreshInFlight.current = false;
    }
  }, [loadSummary, loadTabData, tab]);

  const syncNow = useCallback(async () => {
    if (!navigator.onLine) return;
    await loadTabData(tab);
    if (tab !== "overview") await loadSummary();
  }, [loadSummary, loadTabData, tab]);

  const loadTrend = useCallback(async (next?: { days?: string; groupId?: string; customerId?: string }) => {
    const days = next?.days ?? trendDays;
    const groupId = next?.groupId ?? trendGroupId;
    const customerId = next?.customerId ?? trendCustomerId;
    setTrendDays(days);
    setTrendGroupId(groupId);
    setTrendCustomerId(customerId);
    const [trendData, impactTrendData, currentTrendData] = await Promise.all([
      portalFetch<TrendPoint[]>(portal, analyticsPath(days, groupId, customerId, riskReviewEnd, "10")),
      portalFetch<TrendPoint[]>(portal, analyticsHistoryPath(groupId, customerId, riskReviewEnd, "10")),
      portalFetch<TrendPoint[]>(portal, analyticsPath("7", groupId, customerId, "", "10")),
    ]);
    setAnalysisTrends(trendData as TrendPoint[]);
    setImpactTrends(impactTrendData as TrendPoint[]);
    setAnalysisCurrentTrend((currentTrendData as TrendPoint[]).at(-1) ?? null);
  }, [portal, riskReviewEnd, trendCustomerId, trendDays, trendGroupId]);

  function switchTab(nextTab: TabId) {
    setTrendReturn(null);
    if (nextTab === "record" && tab !== "record") recordDateModeRef.current = "AUTO";
    setTab(nextTab);
  }

  function openTrend(next: Partial<TrendFilterState>, label: string, customerFocus?: CustomerFocusState) {
    setTrendReturn({
      tab,
      label,
      trendFilter: { days: trendDays, groupId: trendGroupId, customerId: trendCustomerId },
      scrollY: typeof window === "undefined" ? 0 : window.scrollY,
      customerFocus,
    });
    setTab("trends");
    void loadTrend({
      days: next.days ?? trendDays,
      groupId: next.groupId ?? trendGroupId,
      customerId: next.customerId ?? trendCustomerId,
    });
  }

  function restoreTrendReturn() {
    if (!trendReturn) return;
    const target = trendReturn;
    setTrendReturn(null);
    setTrendDays(target.trendFilter.days);
    setTrendGroupId(target.trendFilter.groupId);
    setTrendCustomerId(target.trendFilter.customerId);
    if (target.tab === "customers" && target.customerFocus) {
      setCustomersViewState((current) => ({
        ...current,
        focusCustomerId: target.customerFocus!.customerId,
        focusGroupId: target.customerFocus!.groupId,
        focusSalespersonId: target.customerFocus!.salespersonId,
        focusToken: Date.now(),
      }));
    }
    setTab(target.tab);
    if (!(target.tab === "customers" && target.customerFocus)) {
      window.setTimeout(() => window.scrollTo({ top: target.scrollY, behavior: "auto" }), 80);
    }
  }

  const loadSalesManagement = useCallback(async (date = managementDate) => {
    if (!isAdminLike(user.role)) return;
    setManagementDate(date);
    setSalesManagement(await portalFetch<SalesManagement>(portal, `/api/sales-management?date=${date}`) as SalesManagement);
  }, [managementDate, portal, user.role]);

  const loadPurchaseRecordDate = useCallback(async (date: string) => {
    const previousMode = recordDateModeRef.current;
    recordDateModeRef.current = "MANUAL";
    setError("");
    try {
      const [purchaseData, planData, closeData] = await Promise.all([
        load<Purchase[]>(`/api/purchases?from=${date}&to=${date}`),
        load<Plan[]>(`/api/plans?date=${date}`),
        load<DailyCloseView>(`/api/daily-close?date=${date}`),
      ]);
      if (date === closeData.activeDate) recordDateModeRef.current = "AUTO";
      setRecordDate(date);
      setPurchases(purchaseData);
      setRecordPlans(planData);
      setDailyClose(closeData);
    } catch (cause) {
      recordDateModeRef.current = previousMode;
      setError(cause instanceof Error ? cause.message : "入金明细加载失败");
    }
  }, [load]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const onlineHandler = () => { setOnline(true); void syncNow(); };
    const offlineHandler = () => setOnline(false);
    const visibilityHandler = () => {
      if (!document.hidden && navigator.onLine && tab !== "settings") void refreshFromServer({ silent: true });
    };
    const installHandler = (event: Event) => { event.preventDefault(); setInstallPrompt(event); };
    window.addEventListener("online", onlineHandler);
    window.addEventListener("offline", offlineHandler);
    window.addEventListener("beforeinstallprompt", installHandler);
    document.addEventListener("visibilitychange", visibilityHandler);
    return () => {
      window.removeEventListener("online", onlineHandler);
      window.removeEventListener("offline", offlineHandler);
      window.removeEventListener("beforeinstallprompt", installHandler);
      document.removeEventListener("visibilitychange", visibilityHandler);
    };
  }, [refreshFromServer, syncNow, tab]);

  useEffect(() => {
    if (tab !== "overview") void loadTabData(tab);
  }, [tab]);

  useEffect(() => {
    const intervalMs = user.role === "SALESPERSON" ? 15000 : 5000;
    const timer = window.setInterval(() => {
      if (document.hidden || !navigator.onLine || tab === "settings") return;
      void refreshFromServer({ silent: true });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [refreshFromServer, tab, user.role]);

  useEffect(() => {
    if (tab !== "record" || user.role !== "SALESPERSON" || !dailyClose?.nextRolloverAt) return;
    const delay = Math.max(0, new Date(dailyClose.nextRolloverAt).valueOf() - Date.now()) + 250;
    const timer = window.setTimeout(() => {
      if (recordDateModeRef.current === "AUTO") void refreshFromServer({ silent: true });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [dailyClose?.nextRolloverAt, refreshFromServer, tab, user.role]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 2000);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 2000);
    return () => window.clearTimeout(timer);
  }, [error]);

  async function mutate(
    endpoint: string,
    method: "POST" | "PATCH" | "DELETE",
    body: unknown,
    success: string,
    options?: { rethrow?: boolean },
  ) {
    setError("");
    try {
      if (!navigator.onLine) throw new Error("当前无网络，操作未保存，请联网后重试");
      const result = await portalFetch<any>(portal, endpoint, { method, body: JSON.stringify(body) });
      setMessage((result as any)?.approvalPending
        ? (result as any)?.supersededCount
          ? "已用本次申请替换之前的待审批操作"
          : "已提交管理员审批，通过后生效"
        : success);
      await loadTabData(tab, { silent: true });
      if (tab !== "overview") await loadSummary();
      if (endpoint === "/api/settings") await loadOverview({ silent: true });
      return result;
    } catch (cause) {
      if (options?.rethrow) throw cause;
      setError(cause instanceof Error ? cause.message : "保存失败");
      return false;
    }
  }

  async function markRiskAlerts(alerts: RiskAlert[], success: string) {
    const pendingAlerts = alerts.filter((alert) => !alert.handledAt);
    if (!pendingAlerts.length) return;
    setError("");
    try {
      if (!navigator.onLine) throw new Error("当前无网络，操作未保存，请联网后重试");
      await Promise.all(pendingAlerts.map((alert) => (
        portalFetch<any>(portal, "/api/analytics/risk", { method: "POST", body: JSON.stringify({ alertKey: alert.key }) })
      )));
      setMessage(success);
      await loadOverview({ silent: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    }
  }

  const todayPlans = summary?.todayPlans ?? (summary?.todayPlan ? [summary.todayPlan] : plans.filter((plan) => dateOnly(plan.businessDate) === today()));
  const yesterdayPlans = summary?.yesterdayPlans ?? (summary?.yesterdayPlan ? [summary.yesterdayPlan] : plans.filter((plan) => dateOnly(plan.businessDate) === yesterday()));
  const currentTrend = overviewTrends.at(-1);
  const streakImpact = useMemo(() => buildStreakImpact(impactTrends), [impactTrends]);
  const riskAlerts = riskSummary?.alerts ?? [];
  const activeTrendGroups = useMemo(() => groups.filter((group) => group.status === "ACTIVE"), [groups]);
  const activeTrendCustomers = useMemo(() => customers.filter((customer) => {
    if (customer.status !== "ACTIVE") return false;
    if (customer.group.status && customer.group.status !== "ACTIVE") return false;
    if (trendGroupId && customer.group.id !== trendGroupId) return false;
    return true;
  }), [customers, trendGroupId]);
  const trendTitle = trendCustomerId
    ? `${customers.find((customer) => customer.id === trendCustomerId)?.remarkName || customers.find((customer) => customer.id === trendCustomerId)?.name || "客户"} · 跟单走势`
    : trendGroupId
      ? `${groups.find((group) => group.id === trendGroupId)?.name ?? "群"} · 跟单走势`
      : "红黑与跟单变化";
  const todayPlanGroups = useMemo(() => {
    const grouped = new Map<string, Plan[]>();
    for (const plan of todayPlans) grouped.set(plan.sessionKey, [...(grouped.get(plan.sessionKey) ?? []), plan]);
    return [...grouped.values()].sort((left, right) => (left[0]?.sortOrder ?? 0) - (right[0]?.sortOrder ?? 0));
  }, [todayPlans]);

  const navTabs: Array<[(typeof tabs)[number][0], string, string]> = user.role === "SALESPERSON"
    ? tabs.filter(([id]) => id !== "settings").map(([id, label, icon]) => [id, label, icon])
    : tabs
      .filter(([id]) => id !== "record")
      .map(([id, label, icon]) => id === "payouts" ? [id, "销售", "管"] : [id, label, icon]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-row compact"><div className="brand-mark tiny"><img src="/deposit-console.svg?v=1" alt="" /></div><div><strong>入金后台</strong><span>{user.displayName} · {portal}</span></div></div>
        <div className={`sync-pill ${online ? "online" : "offline"}`} onClick={() => void syncNow()}>
          <i />{online ? "已联网" : "离线"}
        </div>
      </header>

      <main className="content">
        {message && <div className="toast success" onClick={() => setMessage("")}>{message}</div>}
        {error && <div className="toast error" onClick={() => setError("")}>{error}</div>}
        {loading && <div className="loading-line" />}

        {tab === "overview" && (
          <section className="section-stack">
            <div className="hero-grid">
              {todayPlanGroups.length > 1 ? (
                todayPlanGroups.map((sessionPlans) => (
                  <PlanSummaryCard
                    key={sessionPlans[0].sessionKey}
                    label="今日方案"
                    plans={sessionPlans}
                    emptyTitle="尚未设置今日方案"
                    emptyText="管理员可在设置中录入今天新方案"
                  />
                ))
              ) : (
                <>
                  <PlanSummaryCard
                    label="昨日方案"
                    plans={yesterdayPlans}
                    emptyTitle="尚未设置昨日方案"
                    emptyText="管理员可在设置中补充昨日方案和开奖结果"
                  />
                  <PlanSummaryCard
                    label="今日方案"
                    plans={todayPlans}
                    emptyTitle="尚未设置今日方案"
                    emptyText="管理员可在设置中录入今天新方案"
                  />
                </>
              )}
            </div>
            <div className="metric-grid">
              <article className="metric"><span>今日跟单</span><strong>{summary?.todayPurchaseCount ?? 0}</strong><small>人</small></article>
              <article className="metric"><span>今日总额</span><strong>{yuan(summary?.todayAmountCents)}</strong><small>含普通和特殊票单</small></article>
              <article className="metric session-amount-summary-card">
                <span>今天普通票单</span>
                <strong>{yuan(summary?.todayRegularAmountCents ?? regularAmountCents(summary?.todayAmountCents ?? "0", summary?.todaySpecialTicketAmountCents ?? "0"))}</strong>
                {summary?.todaySessionAmountCents && summary.todaySessionAmountCents.length > 0 ? (
                  <div className="session-amount-summary-list">
                    {summary.todaySessionAmountCents.map((session) => {
                      const regularAmount = session.regularAmountCents ?? regularAmountCents(session.amountCents, session.specialTicketAmountCents).toString();
                      return (
                        <div className="session-amount-summary-item" key={`${session.sessionKey}:${session.variantKey ?? "A"}`}>
                          <span className="session-amount-summary-line">
                            <em>{[session.sessionName, session.variantName?.trim()].filter(Boolean).join(" · ")}</em>
                            <b>{yuan(regularAmount)}</b>
                          </span>
                          {BigInt(regularAmount) > 0n && (
                            <small className="session-payment-breakdown">
                              {regularPaymentMethods.map((method) => `${regularPaymentMethodLabels[method]} ${yuan(paymentMethodAmount(session.paymentMethodAmountCents, method))}`).join(" · ")}
                            </small>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <small>已实付</small>
                )}
              </article>
              <article className="metric"><span>今日特殊票单</span><strong>{yuan(summary?.todaySpecialTicketAmountCents)}</strong><small>已实付</small></article>
              <PaymentMethodSummaryCard totals={summary?.todayPaymentMethodAmountCents} formatAmount={yuan} />
              <article className="metric"><span>今日跟单率</span><strong>{currentTrend?.followRate ?? 0}%</strong><small>近10天活跃池</small></article>
              {user.role === "SALESPERSON" && <article className="metric"><span>当月业绩</span><strong>{yuan(summary?.monthlyPerformanceCents)}</strong><small>当月提成 {yuan(summary?.monthlyCommissionCents)}{BigInt(summary?.monthlyPerformanceAdjustmentCents ?? "0") > 0n ? ` · 保留业绩 ${yuan(summary?.monthlyPerformanceAdjustmentCents)}` : ""}</small></article>}
              <article className={`metric warn ${user.role !== "SALESPERSON" ? "pending-payout-detail" : ""}`}>
                <span>待派奖</span>
                <strong>{yuan(summary?.pendingPayoutAmountCents)}</strong>
                <small>共 {summary?.pendingPayoutCount ?? 0} 人</small>
                {user.role !== "SALESPERSON" && (summary?.pendingPayoutBySalesperson?.length ?? 0) > 0 && (
                  <div className="pending-payout-sales-list" aria-label="按销售统计待派奖">
                    {summary?.pendingPayoutBySalesperson?.map((salesperson) => (
                      <div key={salesperson.salespersonId}>
                        <em>{salesperson.salespersonName}</em>
                        <b>{salesperson.pendingPayoutCount} 人 · {yuan(salesperson.pendingPayoutAmountCents)}</b>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </div>
            {user.role === "SALESPERSON" && riskAlerts.length > 0 && (
              <SalesRiskPanel riskSummary={riskSummary} alerts={riskAlerts} onHandle={(alerts, success) => void markRiskAlerts(alerts, success)} />
            )}
            {user.role !== "SALESPERSON" && riskAlerts.length > 0 && (
              <AdminRiskPanel riskSummary={riskSummary} alerts={riskAlerts} onHandle={(alerts, success) => void markRiskAlerts(alerts, success)} />
            )}
            <section className="panel">
              <div className="panel-head"><div><h2>近15天跟单走势</h2></div><button className="text-button" onClick={() => openTrend({}, "返回总览")}>查看分析 →</button></div>
              <TrendChart data={overviewTrends.slice(-14)} />
            </section>
          </section>
        )}

        {tab === "record" && user.role === "SALESPERSON" && (
          <RecordTab preferenceKey={user.id} groups={groups} customers={customers} purchases={purchases} plans={recordPlans} dailyClose={dailyClose} date={recordDate} onDateChange={loadPurchaseRecordDate} mutate={mutate} onError={setError} />
        )}

        {tab === "customers" && (
          <CustomersTab
            portal={portal}
            user={user}
            groups={groups}
            customers={customers}
            mutate={mutate}
            onViewTrend={(customerId) => {
              const customer = customers.find((item) => item.id === customerId);
              openTrend(
                { groupId: customer?.group.id ?? "", customerId },
                "返回客户",
                customer ? { customerId, groupId: customer.group.id, salespersonId: customer.salesperson.id } : undefined,
              );
            }}
            viewState={customersViewState}
            onViewStateChange={setCustomersViewState}
            transferSalespeople={accounts
              .filter((account) => account.role === "SALESPERSON" && account.active !== false)
              .map((account) => ({ id: account.id, displayName: account.displayName, username: account.username, active: account.active }))}
          />
        )}

        {tab === "trends" && (
          <section className="section-stack">
            <div className="title-row"><div><span className="eyebrow">行为分析</span><h1>{trendTitle}</h1>{trendReturn && <button className="button small ghost back-button" type="button" onClick={restoreTrendReturn}>← {trendReturn.label}</button>}</div><div className="inline-form compact">
              <select className="select" value={trendGroupId} onChange={(e) => void loadTrend({ days: trendDays, groupId: e.target.value, customerId: "" })}>
                <option value="">全部群</option>
                {activeTrendGroups.map((group) => <option key={group.id} value={group.id}>{group.salesperson?.displayName ? `${group.salesperson.displayName} · ` : ""}{group.name}</option>)}
              </select>
              <select className="select" value={trendCustomerId} onChange={(e) => {
                const customer = customers.find((item) => item.id === e.target.value);
                void loadTrend({ days: trendDays, groupId: customer ? customer.group.id : trendGroupId, customerId: e.target.value });
              }}>
                <option value="">全部客户</option>
                {activeTrendCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.remarkName || customer.name} · {customer.group.name}</option>)}
              </select>
              <select className="select" value={trendDays} onChange={(e) => void loadTrend({ days: e.target.value, groupId: trendGroupId, customerId: trendCustomerId })}><option value="7">近7日</option><option value="30">近30日</option><option value="90">近90日</option></select>
            </div></div>
            <div className="panel"><TrendChart data={analysisTrends} /></div>
            <RedBlackPlanRecords plans={plans} />
            <StreakImpactPanel trends={impactTrends} impacts={streakImpact} currentActual={analysisCurrentTrend} />
            <TrendRecordsPanel records={analysisTrends} userRole={user.role} portal={portal} />
          </section>
        )}

        {tab === "payouts" && user.role === "SALESPERSON" && (
          <PayoutTab payouts={payouts} specialTickets={specialTicketPayouts} userRole={user.role} mutate={mutate} />
        )}

        {tab === "payouts" && user.role !== "SALESPERSON" && salesManagement && (
          <SalesManagementTab portal={portal} data={salesManagement} date={managementDate} userRole={user.role} specialTickets={specialTicketPayouts} onDateChange={loadSalesManagement} mutate={mutate} />
        )}

        {tab === "settings" && (
          <SettingsPanel user={user} portal={portal} plans={plans} accounts={accounts} settings={settings} installPrompt={installPrompt} mutate={mutate} />
        )}
      </main>

      <nav className="bottom-nav">
        {navTabs.map(([id, label, icon]) => <button key={id} className={tab === id ? "active" : ""} onClick={() => switchTab(id)}><span>{icon}</span>{label}{id === "payouts" && user.role === "SALESPERSON" && (summary?.pendingPayoutCount ?? 0) > 0 && <em>{summary?.pendingPayoutCount}</em>}{id === "payouts" && user.role !== "SALESPERSON" && (summary?.pendingAdjustmentCount ?? 0) > 0 && <em>{summary?.pendingAdjustmentCount}</em>}</button>)}
      </nav>
    </div>
  );
}

function RecordTab({ preferenceKey, groups, customers, purchases, plans, dailyClose, date, onDateChange, mutate, onError }: { preferenceKey: string; groups: Group[]; customers: Customer[]; purchases: Purchase[]; plans: Plan[]; dailyClose: DailyCloseView | null; date: string; onDateChange: (date: string) => Promise<void>; mutate: (...args: any[]) => Promise<any>; onError: (message: string) => void }) {
  const [groupId, setGroupId] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [sessionKey, setSessionKey] = useState("");
  const [variantKey, setVariantKey] = useState("");
  const [isSpecialTicket, setIsSpecialTicket] = useState(false);
  const [amountInput, setAmountInput] = useState("");
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState<RegularPaymentMethod[]>([]);
  const [paymentAmountInputs, setPaymentAmountInputs] = useState<Record<RegularPaymentMethod, string>>(emptyPaymentInputAmounts);
  const planDefaultsStorageKey = `ticai:record-plan-defaults:${preferenceKey}`;
  const [planDefaults, setPlanDefaults] = useState<RecordPlanDefaults>(() => {
    if (typeof window === "undefined") return emptyRecordPlanDefaults;
    try {
      return parseRecordPlanDefaults(window.localStorage.getItem(planDefaultsStorageKey));
    } catch {
      return emptyRecordPlanDefaults;
    }
  });
  const [voidChoiceGroup, setVoidChoiceGroup] = useState<CustomerPurchaseGroup<Purchase> | null>(null);
  const [voidTargetKey, setVoidTargetKey] = useState("");

  function savePlanDefaults(next: RecordPlanDefaults) {
    try {
      window.localStorage.setItem(planDefaultsStorageKey, JSON.stringify(next));
      setPlanDefaults(next);
    } catch {
      onError("默认场次和方案保存失败，请检查浏览器存储权限");
    }
  }
  const activeGroups = useMemo(() => groups.filter((group) => group.status === "ACTIVE"), [groups]);
  const activeCustomers = useMemo(() => {
    const keyword = customerSearch.trim().toLowerCase();
    return customers.filter((customer) => {
      if (customer.status !== "ACTIVE") return false;
      if (customer.group.status && customer.group.status !== "ACTIVE") return false;
      if (groupId && customer.group.id !== groupId) return false;
      if (!keyword) return true;
      return [customer.name, customer.phone, customer.wechat, customer.group.name]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(keyword));
    });
  }, [customers, groupId, customerSearch]);

  useEffect(() => {
    if (!activeCustomers.length) {
      setCustomerId("");
      return;
    }
    if (!activeCustomers.some((customer) => customer.id === customerId)) {
      setCustomerId(activeCustomers[0].id);
    }
  }, [activeCustomers, customerId]);
  const sortedPlans = useMemo(() => [...plans].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.variantKey || "A").localeCompare(b.variantKey || "A")), [plans]);
  const sessionOptions = useMemo(() => {
    const options = new Map<string, { sessionKey: string; sessionName: string; sortOrder: number; planCount: number }>();
    for (const plan of sortedPlans) {
      const current = options.get(plan.sessionKey);
      if (current) current.planCount += 1;
      else options.set(plan.sessionKey, {
        sessionKey: plan.sessionKey,
        sessionName: plan.sessionName || plan.sessionKey,
        sortOrder: plan.sortOrder ?? 0,
        planCount: 1,
      });
    }
    return [...options.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.sessionName.localeCompare(b.sessionName, "zh-CN"));
  }, [sortedPlans]);
  const selectedSessionKey = resolveRecordSessionKey(sessionOptions, sessionKey, planDefaults.sessionKey);
  const selectedSessionPlans = useMemo(() => sortedPlans.filter((plan) => plan.sessionKey === selectedSessionKey), [selectedSessionKey, sortedPlans]);
  const selectedVariantKey = resolveRecordVariantKey(selectedSessionPlans, variantKey, planDefaults.variantKey, isSpecialTicket);
  const dayRecords = useMemo(() => purchases
    .filter((purchase) => dateOnly(purchase.businessDate) === date)
    .sort((a, b) => new Date(b.updatedAt ?? b.createdAt ?? b.businessDate).valueOf() - new Date(a.updatedAt ?? a.createdAt ?? a.businessDate).valueOf()), [date, purchases]);
  const dayRecordGroups = useMemo(() => groupPurchasesByCustomer(dayRecords), [dayRecords]);
  const isTodayView = date === today();
  const changeRecordDate = async (nextDate: string) => {
    setSessionKey("");
    setVariantKey("");
    await onDateChange(nextDate);
  };
  const confirmDailyClose = async () => {
    if (!dailyClose?.canConfirm) return;
    if (!doubleConfirm(
      `确认 ${date} 账目无误？跟单 ${dailyClose.current.purchaseCount} 人，总额 ${yuan(dailyClose.current.receivedAmountCents)}。`,
      "再次确认。确认后新增、修改或作废该日期的入金，都必须提交管理员审批。",
    )) return;
    await mutate("/api/daily-close", "POST", { businessDate: date }, `${date} 账目已确认`);
  };
  const voidPurchase = async (purchase: Purchase, scope: PurchaseVoidScope) => {
    const parts = purchaseVoidParts(purchase);
    const name = purchase.customer.remarkName || purchase.customer.name;
    const targetLabel = scope === "REGULAR" ? "普通单" : scope === "SPECIAL" ? "特殊票单" : "购买记录";
    const secondConfirm = scope === "REGULAR"
      ? `再次确认只作废普通单 ${yuan(parts.regular)}，特殊票单 ${yuan(parts.special)} 会保留。`
      : scope === "SPECIAL"
        ? `再次确认只作废特殊票单 ${yuan(parts.special)}，普通单 ${yuan(parts.regular)} 会保留。`
        : "再次确认作废该记录。作废后不计入金额和派奖。";
    if (!doubleConfirm(`确认作废“${name}”${date} 的${targetLabel}？`, secondConfirm)) return;
    const result = await mutate("/api/purchases", "PATCH", {
      id: purchase.id,
      version: purchase.version,
      status: "VOIDED",
      voidScope: scope,
    }, scope === "REGULAR" ? "普通单已作废，特殊票单已保留" : scope === "SPECIAL" ? "特殊票单已作废，普通单已保留" : "记录已作废");
    if (result) {
      setVoidChoiceGroup(null);
      setVoidTargetKey("");
    }
  };

  return (
    <section className="section-stack">
      <div>
        <span className="eyebrow">快速录入</span>
        <h1>记录客户实付金额</h1>
        <p className="muted">保存即表示客户已经付款并统一出票。默认显示全部客户，也可以先选群再找客户。</p>
      </div>
      <form className="panel form-grid" onSubmit={async (event) => {
        event.preventDefault();
        const formElement = event.currentTarget;
        if (!isSpecialTicket && !selectedPaymentMethods.length) {
          onError("尚未选择客户支付方式");
          return;
        }
        if (sessionOptions.length > 1 && !selectedSessionKey) {
          onError("请选择场次");
          return;
        }
        if (!isSpecialTicket && selectedSessionPlans.length > 1 && !selectedVariantKey) {
          onError("请选择方案");
          return;
        }
        const form = new FormData(formElement);
        const submittedMethods = [...selectedPaymentMethods];
        const submittedPaymentInputs = { ...paymentAmountInputs };
        const regularPaymentAmounts = (() => {
          if (isSpecialTicket) return undefined;
          if (submittedMethods.length === 1) return { [submittedMethods[0]]: amountInput };
          return Object.fromEntries(submittedMethods.map((method) => [method, submittedPaymentInputs[method]]));
        })();
        if (!isSpecialTicket && submittedMethods.length > 1) {
          const expected = paymentInputCents(amountInput);
          const allocated = submittedMethods.map((method) => paymentInputCents(submittedPaymentInputs[method]));
          if (expected === null || allocated.some((value) => value === null || value <= 0n)) {
            onError("请输入每种支付方式的具体金额");
            return;
          }
          if (allocated.reduce<bigint>((sum, value) => sum + (value ?? 0n), 0n) !== expected) {
            onError("支付方式金额合计必须等于实付金额");
            return;
          }
        }
        setSelectedPaymentMethods([]);
        setPaymentAmountInputs(emptyPaymentInputAmounts());
        const ok = await mutate("/api/purchases", "POST", {
          clientId: newClientId("purchase"),
          customerId: form.get("customerId"),
          businessDate: form.get("businessDate"),
          sessionKey: selectedSessionKey || undefined,
          variantKey: isSpecialTicket ? undefined : selectedVariantKey || undefined,
          amount: form.get("amount"),
          isSpecialTicket,
          regularPaymentAmounts,
          note: form.get("note"),
        }, "购买记录已保存");
        if (ok) {
          formElement.reset();
          setIsSpecialTicket(false);
          setAmountInput("");
          setSessionKey("");
          setVariantKey("");
          setSelectedPaymentMethods([]);
          setPaymentAmountInputs(emptyPaymentInputAmounts());
        } else if (!isSpecialTicket) {
          setSelectedPaymentMethods(submittedMethods);
          setPaymentAmountInputs(submittedPaymentInputs);
        }
      }}>
        <label>按群筛选
          <select className="select" value={groupId} onChange={(event) => setGroupId(event.target.value)}>
            <option value="">全部客户</option>
            {activeGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </label>
        <label>搜索客户
          <input className="input" value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} placeholder="昵称、手机号、微信号" />
        </label>
        <label className="full">客户
          <select className="select" name="customerId" value={customerId} onChange={(event) => setCustomerId(event.target.value)} required>
            <option value="">{activeCustomers.length ? "选择客户" : "暂无可选客户"}</option>
            {activeCustomers.map((customer) => <option key={customer.id} value={customer.id}>{groupId ? customer.name : `${customer.name} · ${customer.group.name}`}</option>)}
          </select>
        </label>
        <label>日期<input className="input" type="date" name="businessDate" value={date} max={dailyClose?.eligibleDate ?? today()} required onChange={(event) => void changeRecordDate(event.target.value)} /></label>
        <div className="plan-choice-field">
          <span className="plan-choice-title">场次</span>
          <div className="plan-choice-row">
            <select className="select" aria-label="场次" value={selectedSessionKey} onChange={(event) => { setSessionKey(event.target.value); setVariantKey(""); }} required={sessionOptions.length > 1}>
              {!sessionOptions.length && <option value="">默认场次</option>}
              {sessionOptions.length > 1 && <option value="">选择场次</option>}
              {sessionOptions.map((session) => (
                <option key={session.sessionKey} value={session.sessionKey}>{session.sessionName}{session.planCount > 1 ? `（${session.planCount}个方案）` : ""}</option>
              ))}
            </select>
            <button
              className={`button ghost plan-default-button ${selectedSessionKey && planDefaults.sessionKey === selectedSessionKey ? "active" : ""}`}
              type="button"
              disabled={!selectedSessionKey}
              aria-label="将当前场次设为默认"
              aria-pressed={Boolean(selectedSessionKey && planDefaults.sessionKey === selectedSessionKey)}
              onClick={() => savePlanDefaults({ ...planDefaults, sessionKey: selectedSessionKey })}
            >{selectedSessionKey && planDefaults.sessionKey === selectedSessionKey ? "✓ 已默认" : "设为默认"}</button>
          </div>
        </div>
        {!isSpecialTicket && selectedSessionPlans.length > 0 && (
          <div className="plan-choice-field">
            <span className="plan-choice-title">方案</span>
            <div className={`plan-choice-row ${selectedSessionPlans.length === 1 ? "single" : ""}`}>
              <select className="select" aria-label="方案" value={selectedVariantKey} onChange={(event) => setVariantKey(event.target.value)} required={selectedSessionPlans.length > 1}>
                {selectedSessionPlans.length > 1 && <option value="">选择方案</option>}
                {selectedSessionPlans.map((plan) => (
                  <option key={plan.id} value={plan.variantKey}>{selectedSessionPlans.length > 1 ? `${plan.variantKey}方案${plan.variantName ? ` · ${plan.variantName}` : ""} · ` : ""}{plan.title} · 赔率 {plan.odds ?? "未填"}</option>
                ))}
              </select>
              {selectedSessionPlans.length > 1 && (
                <button
                  className={`button ghost plan-default-button ${selectedVariantKey && planDefaults.variantKey === selectedVariantKey ? "active" : ""}`}
                  type="button"
                  disabled={!selectedVariantKey}
                  aria-label="将当前方案设为默认"
                  aria-pressed={Boolean(selectedVariantKey && planDefaults.variantKey === selectedVariantKey)}
                  onClick={() => savePlanDefaults({ ...planDefaults, variantKey: selectedVariantKey })}
                >{selectedVariantKey && planDefaults.variantKey === selectedVariantKey ? "✓ 已默认" : "设为默认"}</button>
              )}
            </div>
          </div>
        )}
        <div className="amount-entry-stack">
          <label className="checkbox-line compact"><input type="checkbox" checked={isSpecialTicket} onChange={(event) => { setIsSpecialTicket(event.target.checked); if (event.target.checked) setVariantKey(""); }} /><span>特殊票单</span><small>计入业绩和跟单，不参与自动派奖</small></label>
          <label>实付金额<input className="input amount-input" type="number" name="amount" min="0.01" step="0.01" inputMode="decimal" placeholder="0.00" value={amountInput} onChange={(event) => setAmountInput(event.target.value)} required /></label>
        </div>
        {!isSpecialTicket && (
          <fieldset className="payment-method-field full">
            <legend>客户支付方式</legend>
            <div className="payment-method-options">
              {regularPaymentMethods.map((method) => (
                <button
                  className={selectedPaymentMethods.includes(method) ? "selected" : ""}
                  key={method}
                  type="button"
                  aria-pressed={selectedPaymentMethods.includes(method)}
                  onClick={() => {
                    setSelectedPaymentMethods((current) => current.includes(method)
                      ? current.filter((item) => item !== method)
                      : [...current, method]);
                    if (selectedPaymentMethods.includes(method)) {
                      setPaymentAmountInputs((current) => ({ ...current, [method]: "" }));
                    }
                  }}
                >
                  {regularPaymentMethodLabels[method]}
                </button>
              ))}
            </div>
            {selectedPaymentMethods.length > 1 && (
              <div className="payment-allocation-grid">
                {selectedPaymentMethods.map((method) => (
                  <label key={method}>{regularPaymentMethodLabels[method]}
                    <input
                      className="input"
                      type="number"
                      min="0.01"
                      step="0.01"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={paymentAmountInputs[method]}
                      onChange={(event) => setPaymentAmountInputs((current) => ({ ...current, [method]: event.target.value }))}
                      required
                    />
                  </label>
                ))}
              </div>
            )}
            <small>{selectedPaymentMethods.length > 1 ? "分别填写金额，合计必须等于实付金额" : "可同时选择多个支付方式"}</small>
          </fieldset>
        )}
        <label className="full">备注<input className="input" name="note" maxLength={500} placeholder="可选" /></label>
        <button className="button primary full" type="submit" disabled={!customerId}>保存客户购买记录</button>
      </form>
      <div className="panel">
        <div className="panel-head">
          <div><h2>{isTodayView ? "今日录入" : `${date} 入金明细`}</h2><small className="muted">可切换日期查看历史客户入金。</small></div>
          <label className="date-filter">查看日期<input className="input" type="date" value={date} max={dailyClose?.eligibleDate ?? today()} onChange={(event) => void changeRecordDate(event.target.value)} /></label>
        </div>
        {dailyClose && dailyClose.selectedDate === date && (
          <div className={`close-confirmation-bar ${dailyClose.status.toLowerCase()}`}>
            {date !== dailyClose.activeDate ? (
              <button className="button ghost" type="button" onClick={() => void changeRecordDate(dailyClose.activeDate)}>
                返回 {dailyClose.activeDate} 账目
              </button>
            ) : dailyClose.status === "NO_DATA" ? (
              <button className="button muted-button" type="button" disabled>{date} 暂无入金</button>
            ) : dailyClose.status === "UNCONFIRMED" && dailyClose.pendingAdjustmentCount > 0 ? (
              <button className="button muted-button" type="button" disabled>{date} 等待管理员处理</button>
            ) : dailyClose.canConfirm ? (
              <button className="button primary" type="button" onClick={() => void confirmDailyClose()}>确认 {date} 金额无误</button>
            ) : (dailyClose.status === "CONFIRMED" || dailyClose.status === "CHANGED_AFTER_CONFIRMATION") ? (
              <>
                <button className="button muted-button" type="button" disabled>{date} 已确认</button>
                <small className="muted">{dailyClose.confirmed?.confirmedAt ? `确认时间 ${dateTime(dailyClose.confirmed.confirmedAt)}` : "历史确认记录"}</small>
                {dailyClose.pendingAdjustmentCount > 0 && <small className="danger-text">{dailyClose.pendingAdjustmentCount} 条修改正在等待管理员处理</small>}
                {dailyClose.status === "CHANGED_AFTER_CONFIRMATION" && <small className="danger-text">确认后有已审批修改，请核对当前金额</small>}
              </>
            ) : null}
          </div>
        )}
        <div className="simple-list customer-purchase-list">
          <CustomerPurchaseRows groups={dayRecordGroups} onVoid={(group) => { setVoidChoiceGroup(group); setVoidTargetKey(""); }} />
          {!dayRecords.length && <div className="empty">{isTodayView ? "今天还没有录入记录" : `${date} 没有录入记录`}</div>}
        </div>
      </div>
      {voidChoiceGroup && (() => {
        const selectedTarget = voidChoiceGroup.parts.find((part) => part.key === voidTargetKey) ?? null;
        return (
          <div className="modal-backdrop" onClick={() => { setVoidChoiceGroup(null); setVoidTargetKey(""); }}>
            <div className="customer-detail-modal confirm-modal" onClick={(event) => event.stopPropagation()}>
              <div className="panel-head">
                <div>
                  <span className="eyebrow">作废范围</span>
                  <h2>选择一笔要作废的金额</h2>
                  <small className="muted">{voidChoiceGroup.customerName} · {voidChoiceGroup.groupName} · {date}</small>
                </div>
                <button className="button small ghost" type="button" onClick={() => { setVoidChoiceGroup(null); setVoidTargetKey(""); }}>关闭</button>
              </div>
              <div className="void-target-list" role="radiogroup" aria-label="选择作废金额">
                {voidChoiceGroup.parts.map((part) => (
                  <label className={voidTargetKey === part.key ? "selected" : ""} key={part.key}>
                    <input type="radio" name="voidTarget" value={part.key} checked={voidTargetKey === part.key} onChange={() => setVoidTargetKey(part.key)} />
                    <span><b>{part.label}</b><small>{part.meta}</small></span>
                    <strong>{yuan(part.amountCents)}</strong>
                  </label>
                ))}
              </div>
              <div className="detail-actions">
                <button className="button danger" type="button" disabled={!selectedTarget} onClick={() => selectedTarget && void voidPurchase(selectedTarget.purchase, selectedTarget.scope)}>确认作废选中金额</button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}

function SalesManagementTab({ portal, data, date, userRole, specialTickets, onDateChange, mutate }: { portal: string; data: SalesManagement; date: string; userRole: PortalUser["role"]; specialTickets: SpecialTicketPayoutResponse | null; onDateChange: (date: string) => Promise<void>; mutate: (...args: any[]) => Promise<any> }) {
  const [selectedSalespersonId, setSelectedSalespersonId] = useState<string | null>(null);
  const [selectedSalespersonPurchases, setSelectedSalespersonPurchases] = useState<SalesManagementPurchase[] | null>(null);
  const [salespersonDetailLoading, setSalespersonDetailLoading] = useState(false);
  const [salespersonDetailError, setSalespersonDetailError] = useState("");
  const [showSpecialTickets, setShowSpecialTickets] = useState(false);
  const selectedSalesperson = data.rows.find((row) => row.salespersonId === selectedSalespersonId) ?? null;
  const detailPurchases = selectedSalesperson ? selectedSalespersonPurchases ?? selectedSalesperson.purchases ?? [] : [];
  const commissionTotal = data.rows.reduce((sum, row) => sum + BigInt(row.commissionCents), 0n);
  const companyRevenue = data.companyRevenue ?? { amountCents: "0", purchaseCount: 0, customerCount: 0, periodStartDate: date, lastResetDate: null };
  const dailyRevenue = data.dailyRevenue ?? { amountCents: "0", purchaseCount: 0, customerCount: 0, businessDate: date };
  const canReset = canResetSalesManagement(userRole);
  const canApprove = canApproveAdjustments(userRole);
  const specialPendingCount = specialTickets?.rows.filter((row) => !row.handled).length ?? 0;
  const unconfirmedSalesCount = data.rows.filter((row) => row.status === "UNCONFIRMED").length;
  const statusText = (status: SalesManagement["rows"][number]["status"]) => {
    if (status === "NO_DATA") return "无入金无需确认";
    if (status === "CONFIRMED") return "已确认";
    if (status === "CHANGED_AFTER_CONFIRMATION") return "确认后有已审批修改";
    return "未确认";
  };
  const actionText = (action: SalesManagement["pendingRequests"][number]["action"]) => {
    if (action === "CREATE") return "补录";
    if (action === "VOID") return "作废";
    return "修改金额";
  };
  const closeSalespersonDetail = () => {
    setSelectedSalespersonId(null);
    setSelectedSalespersonPurchases(null);
    setSalespersonDetailError("");
    setSalespersonDetailLoading(false);
  };
  const openSalespersonDetail = async (salespersonId: string) => {
    setSelectedSalespersonId(salespersonId);
    setSelectedSalespersonPurchases(null);
    setSalespersonDetailError("");
    setSalespersonDetailLoading(true);
    try {
      const payload = await portalFetch<{ purchases?: SalesManagementPurchase[] }>(
        portal,
        `/api/sales-management?date=${encodeURIComponent(date)}&detailSalespersonId=${encodeURIComponent(salespersonId)}`,
      );
      setSelectedSalespersonPurchases(Array.isArray(payload.purchases) ? payload.purchases : []);
    } catch (error) {
      setSalespersonDetailError(error instanceof Error ? error.message : "加载销售详情失败");
      setSelectedSalespersonPurchases([]);
    } finally {
      setSalespersonDetailLoading(false);
    }
  };
  useEffect(() => {
    setSelectedSalespersonId(null);
    setSelectedSalespersonPurchases(null);
    setSalespersonDetailError("");
    setSalespersonDetailLoading(false);
  }, [date]);
  const resetSalespersonMonthlySales = (row: SalesManagementRow) => {
    if (!doubleConfirm(
      `确认重置“${row.salespersonName}”的本月销售额和提成？`,
      "再次确认重置。不会删除客户、群、入金、派奖和历史记录，系统会从重置日之后重新累计。",
    )) return;
    void mutate("/api/sales-management", "POST", {
      action: "RESET_COMMISSION",
      salespersonId: row.salespersonId,
      resetDate: today(),
      confirm: true,
    }, "本月销售额和提成已重置");
    closeSalespersonDetail();
  };
  const resetAllMonthlySales = () => {
    if (!doubleConfirm(
      "确认重置全部销售的本月销售额和提成？",
      "再次确认重置全部销售。不会删除客户、群、入金、派奖和历史记录，系统会从重置日之后重新累计。",
    )) return;
    void mutate("/api/sales-management", "POST", {
      action: "RESET_ALL_MONTHLY_SALES",
      resetDate: today(),
      confirm: true,
    }, "全部销售本月销售额和提成已重置");
  };

  if (showSpecialTickets) {
    return (
      <SpecialTicketPayoutPage
        data={specialTickets}
        userRole={userRole}
        mutate={mutate}
        onBack={() => setShowSpecialTickets(false)}
      />
    );
  }

  return (
    <section className="section-stack">
      <div className="title-row">
        <div><span className="eyebrow">销售管理</span><h1>销售业绩</h1></div>
        <div className="title-actions">
          <button className="button ghost" type="button" onClick={() => setShowSpecialTickets(true)}>特殊票单派奖{specialPendingCount > 0 ? ` ${specialPendingCount}` : ""}</button>
          <label className="date-filter">查看日期<input className="input" type="date" value={date} max={today()} onChange={(event) => void onDateChange(event.target.value)} /></label>
        </div>
      </div>

      <div className="metric-grid">
        <article className="metric revenue-metric"><span>当日营业总额</span><strong>{yuan(dailyRevenue.amountCents)}</strong><small>{dailyRevenue.businessDate} · {dailyRevenue.purchaseCount}单 / {dailyRevenue.customerCount}客</small></article>
        <article className="metric revenue-metric"><span>本月总营业额</span><strong>{yuan(companyRevenue.amountCents)}</strong><small>{companyRevenue.periodStartDate} 起 · {companyRevenue.purchaseCount}单 / {companyRevenue.customerCount}客</small>{canReset && <button className="button small ghost metric-action" onClick={() => {
          const resetDate = today();
          if (doubleConfirm(`确认重置本月总营业额？重置日期为 ${resetDate}，系统会从重置日之后重新累计。`, "再次确认重置本月总营业额。历史入金记录不会删除。")) {
            void mutate("/api/sales-management", "POST", { action: "RESET_COMPANY_REVENUE", resetDate, confirm: true }, "本月总营业额已重置");
          }
        }}>重置本月营业额</button>}</article>
        <article className="metric warn"><span>待审批修改</span><strong>{data.pendingAdjustmentCount}</strong><small>销售确认账目后的变动</small></article>
        <article className="metric warn"><span>未确认销售</span><strong>{unconfirmedSalesCount}</strong><small>{date} 有入金但尚未确认</small></article>
        <article className="metric"><span>本月提成</span><strong>{yuan(commissionTotal)}</strong><small>100元提0.5元</small></article>
      </div>

      <section className="panel">
        <div className="panel-head">
          <div><span className="eyebrow">销售账目</span><h2>账目确认状态</h2></div>
          <div className="title-actions">
            <small className="muted">销售确认后，新增、修改或作废入金必须由管理员审批</small>
            {canReset && <button className="button small ghost" onClick={resetAllMonthlySales}>重置全部销售本月销售额和提成</button>}
          </div>
        </div>
        <div className="sales-grid">
          {data.rows.map((row) => (
            <article
              className={`sales-card compact ${row.status.toLowerCase()}`}
              key={row.salespersonId}
              role="button"
              tabIndex={0}
              onClick={() => void openSalespersonDetail(row.salespersonId)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  void openSalespersonDetail(row.salespersonId);
                }
              }}
            >
              <div className="sales-card-head">
                <div><strong>{row.salespersonName}{!row.active ? "（已停用）" : ""}</strong><span>{row.username}{row.portalSlug ? ` · /${row.portalSlug}` : ""}</span></div>
                <b className={`status-tag ${row.status === "CONFIRMED" ? "" : row.status === "CHANGED_AFTER_CONFIRMATION" ? "paused" : "archived"}`}>{statusText(row.status)}</b>
              </div>
              <div className="sales-card-body">
                <div className="sales-metrics">
                  <span>共有客户 <b>{row.activeCustomerCount + row.archivedCustomerCount}</b></span>
                  <span>当前 {row.currentCount}人 / <b>{yuan(row.currentAmountCents)}</b></span>
                  <span>{row.currentSessionRegularAmounts.length > 1 ? "普通合计" : "普通"} <b>{yuan(regularAmountCents(row.currentAmountCents, row.currentSpecialTicketAmountCents))}</b> · 特殊 <b>{yuan(row.currentSpecialTicketAmountCents)}</b></span>
                  <span>确认时 {row.confirmedCount}人 / <b>{yuan(row.confirmedAmountCents)}</b></span>
                  {BigInt(row.commissionAdjustmentCents ?? "0") > 0n && <span>保留业绩 <b>{yuan(row.commissionAdjustmentCents)}</b></span>}
                  {row.changedAfterConfirmation && <span className="danger-text">确认后有管理员已审批修改，请核对当前金额</span>}
                </div>
                <div className="sales-card-breakdowns">
                  {row.currentSessionRegularAmounts.length > 0 && (
                    <div className="sales-session-breakdown" aria-label={`${row.salespersonName} 普通票单场次明细`}>
                      {row.currentSessionRegularAmounts.map((session) => (
                        <span key={`${session.sessionKey}:${session.variantKey ?? "A"}`}><em>{[session.sessionName, session.variantName?.trim()].filter(Boolean).join(" · ")}</em><b>{yuan(session.amountCents)}</b></span>
                      ))}
                    </div>
                  )}
                  <div className="sales-payment-breakdown" aria-label={`${row.salespersonName} 支付方式明细`}>
                    {regularPaymentMethods.map((method) => (
                      <span key={method}><em>{regularPaymentMethodLabels[method]}</em><b>{yuan(paymentMethodAmount(row.paymentMethodAmountCents, method))}</b></span>
                    ))}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head"><div><span className="eyebrow">修改审批</span><h2>已确认账目变动通知</h2></div><small className="muted">批准后才会真正修改记录</small></div>
        <div className="approval-list">
          {data.pendingRequests.map((request) => (
            <article className="approval-card" key={request.id}>
              <div>
                <strong>{request.salesperson.displayName} · {actionText(request.action)}</strong>
                <span>{[dateOnly(request.businessDate), request.sessionKey || "默认场次", request.variantKey && request.variantKey !== "A" ? `${request.variantKey}方案` : "", request.group.name, request.customer.name].filter(Boolean).join(" · ")}</span>
                <span>申请金额 {request.amountCents ? yuan(request.amountCents) : "-"}{paymentBreakdownText(request) ? ` · ${paymentBreakdownText(request)}` : ""}{request.specialTicketAmountCents && BigInt(request.specialTicketAmountCents) > 0n ? ` · 特殊票单 ${yuan(request.specialTicketAmountCents)}` : ""} · 原金额 {request.purchase ? yuan(request.purchase.amountCents) : "无原记录"}{request.purchase && paymentBreakdownText(request.purchase) ? ` · 原${paymentBreakdownText(request.purchase)}` : ""}{request.purchase?.specialTicketAmountCents && BigInt(request.purchase.specialTicketAmountCents) > 0n ? ` · 原特殊 ${yuan(request.purchase.specialTicketAmountCents)}` : ""}</span>
                {request.note && <span>备注：{request.note}</span>}
              </div>
              {canApprove && (
                <div className="approval-actions">
                  <button className="button small primary" onClick={() => {
                    if (doubleConfirm(`确认批准 ${request.salesperson.displayName} 的${actionText(request.action)}申请？`, "再次确认批准。批准后会修改对应销售金额。")) {
                      void mutate("/api/sales-management", "POST", { action: "APPROVE_ADJUSTMENT", requestId: request.id }, "已批准修改");
                    }
                  }}>批准</button>
                  <button className="button small ghost" onClick={() => {
                    if (doubleConfirm(`确认拒绝 ${request.salesperson.displayName} 的${actionText(request.action)}申请？`, "再次确认拒绝。")) {
                      void mutate("/api/sales-management", "POST", { action: "REJECT_ADJUSTMENT", requestId: request.id }, "已拒绝修改");
                    }
                  }}>拒绝</button>
                </div>
              )}
            </article>
          ))}
          {!data.pendingRequests.length && <div className="empty">暂无已确认账目修改申请</div>}
        </div>
      </section>

      {selectedSalesperson && (
        <div className="modal-backdrop" onClick={closeSalespersonDetail}>
          <div className="customer-detail-modal sales-detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="customer-detail-head">
              <div>
                <span className="eyebrow">销售详情</span>
                <h2>{selectedSalesperson.salespersonName}{!selectedSalesperson.active ? "（已停用）" : ""}</h2>
                <p className="muted">{selectedSalesperson.username}{selectedSalesperson.portalSlug ? ` · /${selectedSalesperson.portalSlug}` : ""}</p>
              </div>
              <div className="detail-actions">
                <span className={`status-tag ${selectedSalesperson.status === "CONFIRMED" ? "" : selectedSalesperson.status === "CHANGED_AFTER_CONFIRMATION" ? "paused" : "archived"}`}>{statusText(selectedSalesperson.status)}</span>
                <button className="button small ghost" onClick={closeSalespersonDetail}>关闭</button>
              </div>
            </div>
            <div className="sales-metrics detail">
              <span>当前 {selectedSalesperson.currentCount}人 / <b>{yuan(selectedSalesperson.currentAmountCents)}</b></span>
              <span>当前普通 <b>{yuan(regularAmountCents(selectedSalesperson.currentAmountCents, selectedSalesperson.currentSpecialTicketAmountCents))}</b></span>
              <span>当前特殊 <b>{yuan(selectedSalesperson.currentSpecialTicketAmountCents)}</b></span>
              <span>确认时 {selectedSalesperson.confirmedCount}人 / <b>{yuan(selectedSalesperson.confirmedAmountCents)}</b></span>
              <span>确认时间 <b>{selectedSalesperson.confirmedAt ? new Date(selectedSalesperson.confirmedAt).toLocaleString("zh-CN") : "-"}</b></span>
              {selectedSalesperson.changedAfterConfirmation && <span className="danger-text">确认后有管理员已审批修改，请核对当前金额</span>}
            </div>
            {selectedSalesperson.currentSessionRegularAmounts.length > 0 && (
              <div className="sales-session-breakdown detail" aria-label="当前普通票单场次明细">
                {selectedSalesperson.currentSessionRegularAmounts.map((session) => (
                  <span key={`${session.sessionKey}:${session.variantKey ?? "A"}`}><em>{[`当前${session.sessionName}`, session.variantName?.trim()].filter(Boolean).join(" · ")}</em><b>{yuan(session.amountCents)}</b></span>
                ))}
              </div>
            )}
            {selectedSalesperson.confirmedAt && (
              <section className="close-confirmation-panel confirmed">
                <div className="close-confirmation-head">
                  <div><span className="eyebrow">确认快照</span><strong>{date}</strong></div>
                  {selectedSalesperson.confirmedRegularAmountCents === null || selectedSalesperson.confirmedRegularAmountCents === undefined
                    ? <small className="muted">历史确认仅记录总额</small>
                    : <span className="status-tag">完整明细</span>}
                </div>
                <div className="close-amount-grid">
                  <span><em>跟单客户</em><b>{selectedSalesperson.confirmedCount} 人</b></span>
                  <span><em>确认总额</em><b>{yuan(selectedSalesperson.confirmedAmountCents)}</b></span>
                  {selectedSalesperson.confirmedRegularAmountCents !== null && selectedSalesperson.confirmedRegularAmountCents !== undefined && (
                    <>
                      <span><em>普通票单</em><b>{yuan(selectedSalesperson.confirmedRegularAmountCents)}</b></span>
                      <span><em>特殊票单</em><b>{yuan(selectedSalesperson.confirmedSpecialTicketAmountCents)}</b></span>
                      {(selectedSalesperson.confirmedSessionRegularAmounts ?? []).map((session) => (
                        <span key={`${session.sessionKey}:${session.variantKey ?? "A"}`}><em>{[`确认${session.sessionName}`, session.variantName?.trim()].filter(Boolean).join(" · ")}</em><b>{yuan(session.amountCents)}</b></span>
                      ))}
                      {regularPaymentMethods.map((method) => (
                        <span key={method}><em>{regularPaymentMethodLabels[method]}</em><b>{yuan(paymentMethodAmount(selectedSalesperson.confirmedPaymentMethodAmountCents ?? undefined, method))}</b></span>
                      ))}
                    </>
                  )}
                </div>
                {selectedSalesperson.confirmedRegularAmountCents !== null
                  && selectedSalesperson.confirmedRegularAmountCents !== undefined
                  && selectedSalesperson.confirmedSessionRegularAmounts === null
                  && <small className="muted">历史确认未记录场次明细</small>}
                {selectedSalesperson.changedAfterConfirmation && (
                  <div className="close-confirmation-difference">
                    <span>确认时 <b>{selectedSalesperson.confirmedCount} 人 / {yuan(selectedSalesperson.confirmedAmountCents)}</b></span>
                    <span>当前 <b>{selectedSalesperson.currentCount} 人 / {yuan(selectedSalesperson.currentAmountCents)}</b></span>
                  </div>
                )}
              </section>
            )}
            <div>
              <div className="panel-head"><div><h3>{date} 入金明细</h3><small className="muted">该销售当天所有有效客户入金。</small></div></div>
              <div className="simple-list customer-purchase-list">
                {salespersonDetailLoading && <div className="empty">正在加载入金明细...</div>}
                {!salespersonDetailLoading && salespersonDetailError && <div className="empty">{salespersonDetailError}</div>}
                {!salespersonDetailLoading && !salespersonDetailError && <CustomerPurchaseRows groups={groupPurchasesByCustomer(detailPurchases)} />}
                {!salespersonDetailLoading && !salespersonDetailError && !detailPurchases.length && <div className="empty">{date} 没有入金记录</div>}
              </div>
            </div>
            <div className="sales-stat-grid">
              <span>有效客户 <b>{selectedSalesperson.activeCustomerCount}</b></span>
              <span>无效客户 <b>{selectedSalesperson.archivedCustomerCount}</b></span>
              <span>本月新增有效客户 <b>{selectedSalesperson.activeCustomersThisMonthCount}</b></span>
              <span>本月新增无效客户 <b>{selectedSalesperson.archivedThisMonthCustomerCount}</b></span>
              <span>有效群 <b>{selectedSalesperson.activeGroupCount}</b></span>
              <span>无效群 <b>{selectedSalesperson.archivedGroupCount}</b></span>
              <span>本月新增有效群 <b>{selectedSalesperson.activeGroupsThisMonthCount}</b></span>
              <span>本月新增无效群 <b>{selectedSalesperson.archivedGroupsThisMonthCount}</b></span>
            </div>
            <div className="commission-box">
              <div><span>本月销售额</span><strong>{yuan(selectedSalesperson.commissionBaseCents)}</strong></div>
              <div><span>销售提成</span><strong>{yuan(selectedSalesperson.commissionCents)}</strong></div>
              {BigInt(selectedSalesperson.commissionAdjustmentCents ?? "0") > 0n && <div><span>保留业绩</span><strong>{yuan(selectedSalesperson.commissionAdjustmentCents)}</strong></div>}
              {canReset && <button className="button small ghost" onClick={() => resetSalespersonMonthlySales(selectedSalesperson)}>重置本月销售额和提成</button>}
            </div>
            <p className="muted">上次重置：{selectedSalesperson.commissionResetDate ? dateOnly(selectedSalesperson.commissionResetDate) : "未重置"}</p>
            <details className="mini-details">
              <summary>历史月份销售额</summary>
              <div className="month-sales-list">
                {selectedSalesperson.monthlySales.map((month) => <span key={month.month}>{month.month}<b>{yuan(month.amountCents)}</b><em>{month.purchaseCount}单</em></span>)}
                {!selectedSalesperson.monthlySales.length && <small className="muted">暂无历史月份销售额</small>}
              </div>
            </details>
          </div>
        </div>
      )}
    </section>
  );
}

function payoutCustomerName(payout: Payout) {
  return payout.customer.remarkName || payout.customer.name;
}

function specialTicketCustomerName(row: SpecialTicketPayout) {
  return row.customer.remarkName || row.customer.name;
}

function SpecialTicketPayoutPage({ data, userRole, mutate, onBack }: { data: SpecialTicketPayoutResponse | null; userRole: PortalUser["role"]; mutate: (...args: any[]) => Promise<any>; onBack: () => void }) {
  const rows = data?.rows ?? [];
  const canHandle = userRole === "SALESPERSON" || canApproveAdjustments(userRole);
  const pendingRows = rows.filter((row) => !row.handled);
  const totalSpecial = rows.reduce((sum, row) => sum + BigInt(row.specialTicketAmountCents), 0n);
  const grouped = useMemo(() => {
    const map = new Map<string, { key: string; title: string; total: bigint; pendingCount: number; rows: SpecialTicketPayout[] }>();
    for (const row of rows) {
      const key = `${row.salesperson.id}:${row.group.id}`;
      const title = userRole === "SALESPERSON" ? row.group.name : `${row.salesperson.displayName} · ${row.group.name}`;
      const entry = map.get(key) ?? { key, title, total: 0n, pendingCount: 0, rows: [] };
      entry.total += BigInt(row.specialTicketAmountCents);
      if (!row.handled) entry.pendingCount += 1;
      entry.rows.push(row);
      map.set(key, entry);
    }
    return [...map.values()]
      .map((group) => ({
        ...group,
        rows: [...group.rows].sort((a, b) => specialTicketCustomerName(a).localeCompare(specialTicketCustomerName(b), "zh-CN") || a.id.localeCompare(b.id)),
      }))
      .sort((a, b) => a.title.localeCompare(b.title, "zh-CN") || a.key.localeCompare(b.key));
  }, [rows, userRole]);

  return (
    <section className="section-stack">
      <div className="title-row">
        <div><span className="eyebrow">特殊票单</span><h1>特殊票单派奖</h1><small className="muted">{data?.businessDate ?? yesterday()} · 待处理 {pendingRows.length} 条 · 特殊票单合计 {yuan(totalSpecial)}</small></div>
        <button className="button ghost" type="button" onClick={onBack}>返回</button>
      </div>
      <div className="payout-list">
        {grouped.map((group) => (
          <details className="panel group-panel" key={group.key} open>
            <summary><span>{group.title}</span><small>待处理 {group.pendingCount} 条 · 特殊票单 {yuan(group.total)}</small></summary>
            <div className="payout-list nested">
              {group.rows.map((row) => (
                <article className={`payout-card inner ${row.handled ? "paid" : ""}`} key={row.id}>
                  {row.handled ? <span className="payout-check" aria-label="已处理">✓</span> : <span className="special-ticket-dot" />}
                  <div>
                    <strong>{specialTicketCustomerName(row)}</strong>
                    <span>{row.businessDate} · {row.sessionName ?? "默认场次"} · 总入金 {yuan(row.amountCents)} · 普通 {yuan(row.regularAmountCents)}</span>
                    {row.handled && <span>已处理{row.handledByName ? ` · ${row.handledByName}` : ""}{row.handledAt ? ` · ${dateTime(row.handledAt)}` : ""}</span>}
                  </div>
                  <div className="payout-money"><b>{yuan(row.specialTicketAmountCents)}</b><span>{row.handled ? "已处理" : "待处理"}</span></div>
                  {canHandle && !row.handled && <button className="button small" onClick={() => mutate("/api/special-ticket-payouts", "POST", { purchaseId: row.id }, "特殊票单已处理")}>处理</button>}
                </article>
              ))}
            </div>
          </details>
        ))}
        {!rows.length && <div className="empty">上一交易日暂无特殊票单</div>}
      </div>
    </section>
  );
}

function PayoutTab({ payouts, specialTickets, userRole, mutate }: { payouts: Payout[]; specialTickets: SpecialTicketPayoutResponse | null; userRole: PortalUser["role"]; mutate: (...args: any[]) => Promise<any> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [qrPreview, setQrPreview] = useState<{ title: string; url: string } | null>(null);
  const [showSpecialTickets, setShowSpecialTickets] = useState(false);
  const visiblePayouts = useMemo(() => payouts.filter((payout) => BigInt(payout.expectedCents) > 0n && payout.payoutStatus !== "NONE"), [payouts]);
  const currentPayoutDates = useMemo(() => new Set([today(), yesterday()]), []);
  const currentPayouts = useMemo(() => visiblePayouts.filter((payout) => currentPayoutDates.has(dateOnly(payout.businessDate))), [currentPayoutDates, visiblePayouts]);
  const overduePayouts = useMemo(() => visiblePayouts.filter((payout) => !currentPayoutDates.has(dateOnly(payout.businessDate)) && (payout.payoutStatus === "PENDING" || payout.payoutStatus === "NEEDS_SUPPLEMENT")), [currentPayoutDates, visiblePayouts]);
  const actionable = useMemo(() => [...currentPayouts, ...overduePayouts].filter((payout) => payout.payoutStatus === "PENDING" || payout.payoutStatus === "NEEDS_SUPPLEMENT"), [currentPayouts, overduePayouts]);
  const currentActionable = useMemo(() => currentPayouts.filter((payout) => payout.payoutStatus === "PENDING" || payout.payoutStatus === "NEEDS_SUPPLEMENT"), [currentPayouts]);
  const totalPending = currentActionable.reduce((sum, payout) => sum + (BigInt(payout.differenceCents) > 0n ? BigInt(payout.differenceCents) : 0n), 0n);
  const overdueTotalPending = overduePayouts.reduce((sum, payout) => sum + (BigInt(payout.differenceCents) > 0n ? BigInt(payout.differenceCents) : 0n), 0n);
  const specialPendingCount = specialTickets?.rows.filter((row) => !row.handled).length ?? 0;
  function groupPayoutRows(rows: Payout[]) {
    const map = new Map<string, { key: string; date: string; groupId: string; groupName: string; rows: Payout[] }>();
    for (const payout of rows) {
      const payoutDate = dateOnly(payout.businessDate);
      const key = `${payoutDate}:${payout.group.id}`;
      const entry = map.get(key) ?? { key, date: payoutDate, groupId: payout.group.id, groupName: payout.group.name, rows: [] };
      entry.rows.push(payout);
      map.set(key, entry);
    }
    return [...map.values()]
      .map((group) => ({
        ...group,
        customers: [...group.rows.reduce((customerMap, payout) => {
          const customerId = payout.customer.id;
          const entry = customerMap.get(customerId) ?? { key: `${group.key}:${customerId}`, customerId, rows: [] as Payout[] };
          entry.rows.push(payout);
          customerMap.set(customerId, entry);
          return customerMap;
        }, new Map<string, { key: string; customerId: string; rows: Payout[] }>()).values()]
          .map((customer) => {
            const sortedRows = [...customer.rows].sort((a, b) => {
              const aOrder = a.plan?.sortOrder ?? 0;
              const bOrder = b.plan?.sortOrder ?? 0;
              const aSession = a.plan?.sessionName ?? a.sessionName ?? "默认场次";
              const bSession = b.plan?.sessionName ?? b.sessionName ?? "默认场次";
              return aOrder - bOrder
                || aSession.localeCompare(bSession, "zh-CN")
                || (a.plan?.variantKey ?? a.variantKey ?? "A").localeCompare(b.plan?.variantKey ?? b.variantKey ?? "A")
                || a.id.localeCompare(b.id);
            });
            const summary = summarizePayoutRows(sortedRows);
            return { ...customer, rows: sortedRows, ...summary, difference: summary.remaining };
          })
          .sort((a, b) => payoutCustomerName(a.rows[0]).localeCompare(payoutCustomerName(b.rows[0]), "zh-CN") || a.customerId.localeCompare(b.customerId)),
      }))
      .map((group) => ({
        ...group,
        total: group.customers.reduce((sum, customer) => sum + customer.difference, 0n),
        pendingCount: group.customers.filter((customer) => customer.payableRows.length > 0).length,
        pendingPlanCount: group.customers.reduce((sum, customer) => sum + customer.payableRows.length, 0),
        paidCount: group.customers.filter((customer) => customer.isPaid).length,
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || a.groupName.localeCompare(b.groupName, "zh-CN") || a.groupId.localeCompare(b.groupId));
  }
  const grouped = useMemo(() => groupPayoutRows(currentPayouts), [currentPayouts]);
  const overdueGrouped = useMemo(() => groupPayoutRows(overduePayouts), [overduePayouts]);
  function setCustomerSelected(purchaseIds: string[], checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const purchaseId of purchaseIds) {
        if (checked) next.add(purchaseId);
        else next.delete(purchaseId);
      }
      return [...next];
    });
  }

  function confirmCustomerPayout(rows: Payout[]) {
    return mutate("/api/payouts", "POST", { items: rows.map((payout) => ({ purchaseId: payout.id, clientId: newClientId("payout") })) }, "派奖已确认");
  }

  function payoutRowTitle(row: Payout) {
    const sessionName = row.plan?.sessionName ?? row.sessionName ?? "默认场次";
    const variantName = row.plan ? planVariantText(row.plan) : row.variantName?.trim() || (row.variantKey && row.variantKey !== "A" ? `${row.variantKey}方案` : "");
    return [sessionName, variantName].filter(Boolean).join(" · ");
  }

  function payoutRowStatus(row: Payout, historical = false) {
    const difference = BigInt(row.differenceCents);
    if (row.payoutStatus === "OVERPAID" || difference < 0n) return `多派 ${yuan(-difference)}`;
    if (row.payoutStatus === "NEEDS_SUPPLEMENT" && difference > 0n) return `需补派 ${yuan(difference)}`;
    if (isActionablePayoutRow(row)) return historical ? "历史待派奖" : "待派奖";
    return "已派奖";
  }

  function renderCustomerCard(customer: ReturnType<typeof groupPayoutRows>[number]["customers"][number], historical = false) {
    const payout = customer.rows[0];
    const canPay = customer.payableRows.length > 0;
    const name = payoutCustomerName(payout);
    const multiPlan = customer.rows.length > 1;
    const qrActions = (
      <div className="qr-actions">
        <button className="button tiny ghost" type="button" disabled={!payout.customer.wechatQrUrl} onClick={() => payout.customer.wechatQrUrl && setQrPreview({ title: `${name} · 微信收款码`, url: payout.customer.wechatQrUrl })}>{payout.customer.wechatQrUrl ? "微信收款码" : "未传微信码"}</button>
        <button className="button tiny ghost" type="button" disabled={!payout.customer.alipayQrUrl} onClick={() => payout.customer.alipayQrUrl && setQrPreview({ title: `${name} · 支付宝收款码`, url: payout.customer.alipayQrUrl })}>{payout.customer.alipayQrUrl ? "支付宝收款码" : "未传支付宝码"}</button>
      </div>
    );

    if (!multiPlan) {
      const row = customer.rows[0];
      const payableIds = customer.payableRows.map((item) => item.id);
      const allSelected = payableIds.length > 0 && payableIds.every((id) => selected.includes(id));
      return (
        <article className={`payout-card inner ${customer.isPaid ? "paid" : ""}`} key={customer.key}>
          {customer.isPaid ? <span className="payout-check" aria-label="已派奖">✓</span> : <input type="checkbox" disabled={!canPay} checked={allSelected} onChange={(event) => setCustomerSelected(payableIds, event.target.checked)} />}
          <div><strong>{name}</strong><span>{payoutRowTitle(row)} · {row.plan?.title ?? "无方案"} · 赔率 {row.plan?.odds ?? "未填"} · 基数 {yuan(row.autoPayoutBaseCents)}{BigInt(row.specialTicketAmountCents ?? "0") > 0n ? ` · 特殊票单 ${yuan(row.specialTicketAmountCents)}（不计自动派奖）` : ""}</span>{qrActions}</div>
          <div className="payout-money"><b>{yuan(row.expectedCents)}</b><span>{payoutRowStatus(row, historical)}</span></div>
          {canPay && <button className="button small" onClick={() => confirmCustomerPayout([row])}>确认</button>}
        </article>
      );
    }

    return (
      <article className={`payout-customer-card ${customer.isPaid ? "paid" : ""}`} key={customer.key}>
        <div className="payout-customer-head">
          <div><strong>{name}</strong>{qrActions}</div>
          <div className="payout-customer-total">
            <span>总应派 {yuan(customer.expected)}</span>
            <span>已派 {yuan(customer.paid)}</span>
            <b>剩余待派 {yuan(customer.difference)}</b>
          </div>
        </div>
        <div className="payout-plan-list">
          {customer.rows.map((row) => {
            const payable = isActionablePayoutRow(row);
            const checked = selected.includes(row.id);
            const rowPaid = !payable && BigInt(row.differenceCents) === 0n;
            return (
              <div className={`payout-plan-item ${rowPaid ? "paid" : ""}`} key={row.id}>
                {rowPaid ? <span className="payout-check" aria-label="已派奖">✓</span> : <input type="checkbox" disabled={!payable} checked={checked} onChange={(event) => setCustomerSelected([row.id], event.target.checked)} />}
                <div className="payout-plan-copy">
                  <strong>{payoutRowTitle(row)}</strong>
                  <span>{row.plan?.title ?? "无方案"} · 赔率 {row.plan?.odds ?? "未填"} · 基数 {yuan(row.autoPayoutBaseCents)}{BigInt(row.specialTicketAmountCents ?? "0") > 0n ? ` · 特殊票单 ${yuan(row.specialTicketAmountCents)}（不计自动派奖）` : ""}</span>
                </div>
                <div className="payout-money"><b>{yuan(row.expectedCents)}</b><span>{payoutRowStatus(row, historical)}</span></div>
                {payable && <button className="button small" onClick={() => confirmCustomerPayout([row])}>确认本方案</button>}
              </div>
            );
          })}
        </div>
      </article>
    );
  }

  useEffect(() => {
    const payableIds = new Set(actionable.map((payout) => payout.id));
    setSelected((current) => current.filter((id) => payableIds.has(id)));
  }, [actionable]);

  if (showSpecialTickets) {
    return (
      <SpecialTicketPayoutPage
        data={specialTickets}
        userRole={userRole}
        mutate={mutate}
        onBack={() => setShowSpecialTickets(false)}
      />
    );
  }

  return (
    <section className="section-stack">
      <div className="title-row">
        <div><span className="eyebrow">中奖结算</span><h1>派奖中心</h1><small className="muted">全部群待派奖总额：{yuan(totalPending)}</small></div>
        <div className="title-actions">
          <button className="button ghost" type="button" onClick={() => setShowSpecialTickets(true)}>特殊票单派奖{specialPendingCount > 0 ? ` ${specialPendingCount}` : ""}</button>
          {selected.length > 0 && <button className="button primary" onClick={async () => { await mutate("/api/payouts", "POST", { items: selected.map((purchaseId) => ({ purchaseId, clientId: newClientId("payout") })) }, "批量派奖已确认"); setSelected([]); }}>确认 {selected.length} 个方案</button>}
        </div>
      </div>
      <div className="payout-list">
        {grouped.map((group) => (
          <details className="panel group-panel" key={group.key}>
            <summary><span>{group.date} · {group.groupName}</span><small>待派 {group.pendingCount} 人 / {group.pendingPlanCount} 个方案 · 已派 {group.paidCount} 人 · 待派奖 {yuan(group.total)}</small></summary>
            <div className="payout-list nested">
              {group.customers.map((customer) => renderCustomerCard(customer))}
            </div>
          </details>
        ))}
        {overdueGrouped.length > 0 && (
          <section className="panel overdue-payout-panel">
            <div className="panel-head">
              <div><span className="eyebrow">历史待派奖</span><h2>历史待派奖</h2></div>
              <small className="muted">待派 {overduePayouts.length} 条 · 合计 {yuan(overdueTotalPending)}</small>
            </div>
            <div className="payout-list">
              {overdueGrouped.map((group) => (
                <details className="group-panel" key={group.key}>
                  <summary><span>{group.date} · {group.groupName}</span><small>待派 {group.pendingCount} 人 / {group.pendingPlanCount} 个方案 · 待派奖 {yuan(group.total)}</small></summary>
                  <div className="payout-list nested">
                    {group.customers.map((customer) => renderCustomerCard(customer, true))}
                  </div>
                </details>
              ))}
            </div>
          </section>
        )}
        {!visiblePayouts.length && <div className="empty">暂无派奖任务</div>}
      </div>
      {qrPreview && (
        <div className="modal-backdrop" onClick={() => setQrPreview(null)}>
          <div className="qr-modal" onClick={(event) => event.stopPropagation()}>
            <div className="panel-head"><h2>{qrPreview.title}</h2><button className="button small ghost" onClick={() => setQrPreview(null)}>关闭</button></div>
            <img src={qrPreview.url} alt={qrPreview.title} />
          </div>
        </div>
      )}
    </section>
  );
}

