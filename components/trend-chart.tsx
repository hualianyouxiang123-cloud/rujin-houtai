"use client";

import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";

export type TrendPoint = {
  date: string;
  followerCount: number;
  activeCustomerCount: number;
  followRate: number;
  amountCents: string;
  regularAmountCents?: string;
  specialTicketAmountCents?: string;
  sessionAmounts?: Array<{
    sessionKey: string;
    sessionName: string;
    variantKey: string;
    variantName: string;
    amountCents: string;
    regularAmountCents: string;
    specialTicketAmountCents: string;
  }>;
  averageCents: string;
  baselineFollowRate: number;
  baselineAmountCents: string;
  followRateDropPercent: number;
  amountDropPercent: number;
  rateRisk: boolean;
  amountRisk: boolean;
  result: "PENDING" | "HIT" | "MISS" | "NONE";
  resultLabel?: string;
  planSessions?: Array<{
    sessionKey: string;
    sessionName: string;
    variantKey: string;
    variantName: string;
    title?: string;
    result: "PENDING" | "HIT" | "MISS";
  }>;
  streak: number;
  risk: boolean;
};

const resultLabel: Record<TrendPoint["result"], string> = {
  HIT: "红",
  MISS: "黑",
  PENDING: "待定",
  NONE: "未设置",
};

function yuan(cents: string | number) {
  const amount = Number(cents);
  return Number.isFinite(amount) ? `¥${(amount / 100).toFixed(2)}` : "¥0.00";
}

function positiveCents(value: string | number | undefined) {
  return Number(value ?? 0) > 0;
}

function compactResultLabel(point: TrendPoint) {
  if (point.resultLabel && point.resultLabel !== "待定" && point.resultLabel !== "未设置") return point.resultLabel;
  if (point.result === "HIT") return "红";
  if (point.result === "MISS") return "黑";
  if (point.result === "PENDING") return "待";
  return "未";
}

function markerKind(point: TrendPoint) {
  const label = compactResultLabel(point);
  if (label.includes("红黑")) return "mixed";
  if (point.result === "HIT" || label.includes("红")) return "hit";
  if (point.result === "MISS" || label.includes("黑")) return "miss";
  if (point.result === "PENDING" || label === "待") return "pending";
  return "none";
}

function sessionResultLabel(result: "PENDING" | "HIT" | "MISS") {
  if (result === "HIT") return "红";
  if (result === "MISS") return "黑";
  return "待定";
}

function joinAmountRows(rows: Array<{ sessionName: string; amountCents: string }>) {
  return rows.length ? rows.map((row) => `${row.sessionName} ${yuan(row.amountCents)}`).join(" · ") : "¥0.00";
}

function TrendTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const point = payload.find((item: any) => item?.payload)?.payload as TrendPoint | undefined;
  if (!point) return null;
  const resultText = point.planSessions?.length
    ? point.planSessions.map((session) => `${session.sessionName}${session.title ? ` · ${session.title}` : ""} ${sessionResultLabel(session.result)}`).join(" · ")
    : resultLabel[point.result] ?? "未设置";
  const sessionAmounts = point.sessionAmounts ?? [];
  const regularRows = sessionAmounts
    .filter((session) => positiveCents(session.regularAmountCents))
    .map((session) => ({ sessionName: session.sessionName, amountCents: session.regularAmountCents }));
  const specialRows = sessionAmounts
    .filter((session) => positiveCents(session.specialTicketAmountCents))
    .map((session) => ({ sessionName: session.sessionName, amountCents: session.specialTicketAmountCents }));

  return (
    <div className="chart-tooltip">
      <strong>{point.date}</strong>
      <span>结果：{resultText}</span>
      <span>跟单人数：{point.followerCount} / {point.activeCustomerCount}</span>
      <span>跟单总额：{yuan(point.amountCents)}</span>
      {sessionAmounts.length > 1 && <span>普通票单：{joinAmountRows(regularRows)}</span>}
      {positiveCents(point.specialTicketAmountCents) && <span>特殊票单：{specialRows.length > 1 ? joinAmountRows(specialRows) : yuan(point.specialTicketAmountCents ?? "0")}</span>}
      <span className={point.rateRisk ? "danger" : ""}>跟单率：{point.followRate}%</span>
      {point.amountRisk && <span className="danger">金额较前7日均值下降 {point.amountDropPercent}%</span>}
      {point.rateRisk && <span className="danger">跟单率较前7日均值下降 {point.followRateDropPercent}%</span>}
    </div>
  );
}

function ResultMarker(props: any) {
  const label = String(props.payload?.resultMarkerLabel ?? "");
  const kind = String(props.payload?.resultMarkerKind ?? "none");
  if (typeof props.cx !== "number" || typeof props.cy !== "number" || !label || kind === "none") return null;
  const fill = kind === "hit" ? "#e5383b" : kind === "miss" ? "#111827" : kind === "mixed" ? "#7f1d1d" : "#9aa5b5";
  const width = Math.max(24, label.length * 18 + 10);
  if (label.length > 1) {
    return (
      <g>
        <rect x={props.cx - width / 2} y={props.cy - 12} width={width} height={24} rx={12} fill={fill} />
        <text x={props.cx} y={props.cy + 4} textAnchor="middle" fontSize="10" fontWeight="900" fill="#fff">{label}</text>
      </g>
    );
  }
  return (
    <g>
      <circle cx={props.cx} cy={props.cy} r={12} fill={fill} />
      <text x={props.cx} y={props.cy + 4} textAnchor="middle" fontSize="10" fontWeight="800" fill="#fff">{label}</text>
    </g>
  );
}

export function TrendChart({ data }: { data: TrendPoint[] }) {
  const maxAmount = Math.max(1, ...data.map((item) => Number(item.amountCents) / 100));
  const markerOffset = Math.max(maxAmount * 0.08, 80);
  const markerLine = maxAmount + markerOffset;
  const moneyDomainTop = Math.ceil((markerLine + markerOffset) / 100) * 100;
  const chart = data.map((item) => ({
    ...item,
    label: item.date.slice(5),
    amount: Number(item.amountCents) / 100,
    resultMarker: item.result === "NONE" ? null : markerLine,
    resultMarkerLabel: compactResultLabel(item),
    resultMarkerKind: markerKind(item),
  }));

  return (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height={320}>
        <ComposedChart data={chart} margin={{ top: 28, right: 8, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="#e8edf4" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12 }} />
          <YAxis yAxisId="money" domain={[0, moneyDomainTop]} tick={{ fontSize: 12 }} width={56} />
          <YAxis yAxisId="rate" orientation="right" domain={[0, 110]} ticks={[0, 25, 50, 75, 100]} tick={{ fontSize: 12 }} width={42} />
          <Tooltip content={<TrendTooltip />} />
          <Legend />
          <Bar yAxisId="money" dataKey="amount" name="跟单总额" fill="#26344d" radius={[5, 5, 0, 0]} />
          <Line yAxisId="rate" type="monotone" dataKey="followRate" name="跟单率" stroke="#e5383b" strokeWidth={3} dot={{ r: 3 }} />
          <Scatter yAxisId="money" dataKey="resultMarker" name="红黑" shape={<ResultMarker />} legendType="circle" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
