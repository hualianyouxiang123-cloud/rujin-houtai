"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { PortalUser } from "./portal-client";
import { todayKey } from "@/lib/dates";
import { ApiError, portalFetch } from "@/lib/api-client";

type Group = {
  id: string;
  name: string;
  status: string;
  version: number;
  salespersonId: string;
  createdAt?: string;
  archivedAt?: string | null;
  archivedReason?: string | null;
  salesperson?: { displayName: string };
  _count?: { customers: number };
};
type TransferSalesperson = { id: string; displayName: string; username?: string; active?: boolean };
type FollowMetricType =
  | "follow_3d"
  | "follow_7d"
  | "follow_30d"
  | "never_followed"
  | "no_follow_3d"
  | "no_follow_7d"
  | "lost_warning";
type FollowMetricGroup = {
  groupId: string;
  groupName: string;
  salespersonId: string;
  salespersonName: string;
  count: number;
};
type FollowMetricCustomer = {
  customerId: string;
  customerName: string;
  rawCustomerName?: string;
  salespersonId: string;
  salespersonName: string;
  groupId: string;
  groupName: string;
  lastFollowDate: string;
  lastAmountCents: string;
  lastRegularAmountCents?: string;
  lastSpecialTicketAmountCents?: string;
};
type FollowMetricResponse = {
  businessDate: string;
  type: FollowMetricType;
  count: number;
  groups: FollowMetricGroup[];
  customers: FollowMetricCustomer[];
};
type Customer = {
  id: string;
  name: string;
  remarkName?: string | null;
  wechatQrUrl?: string | null;
  alipayQrUrl?: string | null;
  acquiredAt?: string | null;
  phone?: string;
  wechat?: string;
  status: string;
  note?: string | null;
  archivedAt?: string | null;
  archivedReason?: string | null;
  version: number;
  createdAt?: string;
  group: { id: string; name: string; status?: string };
  salesperson: { id: string; displayName: string };
  stats?: {
    followRate: number;
    denominatorDays: number;
    todayAmountCents: string;
    monthlyAmountCents: string;
    monthlyOrderDays: number;
    cumulativeAmountCents: string;
    activePurchaseCount: number;
  };
};

const followMetricDefinitions: Array<{ type: FollowMetricType; title: string; hint: string; tone?: "warn" }> = [
  { type: "follow_3d", title: "近3天跟单", hint: "去重客户" },
  { type: "follow_7d", title: "近一周跟单", hint: "去重客户" },
  { type: "follow_30d", title: "近一个月跟单", hint: "去重客户" },
  { type: "never_followed", title: "从未跟单", hint: "点开查看客户", tone: "warn" },
  { type: "no_follow_3d", title: "3日未跟单", hint: "距上次3到6天", tone: "warn" },
  { type: "no_follow_7d", title: "7日未跟单", hint: "距上次正好7天", tone: "warn" },
  { type: "lost_warning", title: "流失预警", hint: "超过7天未跟", tone: "warn" },
];

function followMetricTitle(type: FollowMetricType) {
  return followMetricDefinitions.find((item) => item.type === type)?.title ?? "跟单客户";
}

function followMetricEmptyText(type: FollowMetricType) {
  if (type === "never_followed") return "暂无从未跟单客户";
  if (type === "lost_warning") return "暂无流失预警客户";
  if (type.startsWith("follow_")) return "暂无跟单客户";
  return "暂无未跟单客户";
}

type CustomerPayload = {
  name: FormDataEntryValue | null;
  remarkName: FormDataEntryValue | null;
  phone: string;
  wechat: string;
  groupId?: FormDataEntryValue | null;
  acquiredAt: FormDataEntryValue | null;
  note: FormDataEntryValue | null;
  wechatQrUrl?: string;
  alipayQrUrl?: string;
  forceDuplicateArchivedContact?: boolean;
};

type ContactConflictMatch = {
  id: string;
  name: string;
  salespersonName: string;
  groupName: string;
  archivedAt?: string | null;
  matchedFields?: Array<"PHONE" | "WECHAT">;
};

type ContactConflictDetails = {
  code: "ACTIVE_CONTACT_DUPLICATE" | "ARCHIVED_CONTACT_DUPLICATE";
  message?: string;
  matches: ContactConflictMatch[];
};

export type CustomersViewState = {
  search: string;
  showArchived: boolean;
  focusCustomerId?: string;
  focusGroupId?: string;
  focusSalespersonId?: string;
  focusToken?: number;
};

function yuan(cents: string | number | bigint | undefined) {
  return `¥${(Number(cents ?? 0) / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateOnly(value?: string | null) {
  return value ? value.slice(0, 10) : "";
}

function monthStartKey() {
  return `${todayKey().slice(0, 7)}-01`;
}

function statusText(status: string) {
  if (status === "ACTIVE") return "正常";
  if (status === "PAUSED") return "暂停";
  return "无效";
}

function displayName(customer: Customer) {
  return customer.remarkName || customer.name;
}

function doubleConfirm(first: string, second = "请再次确认。这个操作执行后不能直接撤销。") {
  return window.confirm(first) && window.confirm(second);
}

function fileToDataUrl(file: File, label: string) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${label}读取失败`));
    reader.readAsDataURL(file);
  });
}

async function imageFromForm(form: FormData, field: string, label: string) {
  const file = form.get(field);
  if (!(file instanceof File) || file.size === 0) return undefined;
  if (file.size > 800 * 1024) throw new Error(`${label}不能超过 800KB`);
  return fileToDataUrl(file, label);
}

function contactConflictDetails(error: unknown) {
  if (!(error instanceof ApiError) || !error.payload || typeof error.payload !== "object") return null;
  const details = (error.payload as { details?: unknown }).details;
  if (!details || typeof details !== "object") return null;
  const conflict = details as Partial<ContactConflictDetails>;
  if (
    (conflict.code !== "ACTIVE_CONTACT_DUPLICATE" && conflict.code !== "ARCHIVED_CONTACT_DUPLICATE")
    || !Array.isArray(conflict.matches)
  ) return null;
  return conflict as ContactConflictDetails;
}

function contactFieldLabel(fields?: Array<"PHONE" | "WECHAT">) {
  const labels = (fields ?? []).map((field) => field === "PHONE" ? "手机号" : "微信号");
  return labels.length ? labels.join("、") : "联系方式";
}

function conflictMatchLines(matches: ContactConflictMatch[], archived: boolean) {
  return matches.map((match) => {
    const archivedText = archived && match.archivedAt
      ? `｜归档时间：${new Date(match.archivedAt).toLocaleString("zh-CN", { hour12: false })}`
      : "";
    return `${contactFieldLabel(match.matchedFields)}｜客户：${match.name}｜销售：${match.salespersonName}｜客户群：${match.groupName}${archivedText}`;
  }).join("\n");
}

async function mutateCustomerWithContactCheck({
  mutate,
  method,
  payload,
  success,
  action,
}: {
  mutate: (...args: any[]) => Promise<any>;
  method: "POST" | "PATCH";
  payload: CustomerPayload & { id?: string; version?: number };
  success: string;
  action: "新增" | "保存";
}): Promise<any> {
  try {
    return await mutate("/api/customers", method, payload, success, { rethrow: true });
  } catch (error) {
    const conflict = contactConflictDetails(error);
    if (!conflict) {
      window.alert(error instanceof Error ? error.message : `${action}失败`);
      return false;
    }
    if (conflict.code === "ACTIVE_CONTACT_DUPLICATE") {
      window.alert(
        `无法${action}：该手机号或微信号已被启用客户使用。\n\n${conflictMatchLines(conflict.matches, false)}\n\n请核对后使用正确的客户资料。`,
      );
      return false;
    }

    const confirmed = window.confirm(
      `该手机号/微信号对应的客户曾经存在，现已删除/归档。\n\n${conflictMatchLines(conflict.matches, true)}\n\n确认归属信息后，是否仍要继续${action}？`,
    );
    if (!confirmed) return false;
    try {
      return await mutate(
        "/api/customers",
        method,
        { ...payload, forceDuplicateArchivedContact: true },
        success,
        { rethrow: true },
      );
    } catch (retryError) {
      const retryConflict = contactConflictDetails(retryError);
      if (retryConflict?.code === "ACTIVE_CONTACT_DUPLICATE") {
        window.alert(
          `无法${action}：确认期间该联系方式已被启用客户占用。\n\n${conflictMatchLines(retryConflict.matches, false)}`,
        );
      } else {
        window.alert(retryError instanceof Error ? retryError.message : `${action}失败`);
      }
      return false;
    }
  }
}

function customerFollowStats(customer: Customer, windowDays = 30) {
  void windowDays;
  return { rate: customer.stats?.followRate ?? 0, denominatorDays: customer.stats?.denominatorDays ?? 1 };
}

function CustomerCard({
  customer,
  activeGroups,
  user,
  mutate,
  onViewTrend,
  transferSalespeople,
  focused,
}: {
  customer: Customer;
  activeGroups: Group[];
  user: PortalUser;
  mutate: (...args: any[]) => Promise<any>;
  onViewTrend: (customerId: string) => void;
  transferSalespeople: TransferSalesperson[];
  focused?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const amount = BigInt(customer.stats?.cumulativeAmountCents ?? 0);
  const todayAmount = BigInt(customer.stats?.todayAmountCents ?? 0);
  const monthlyAmount = BigInt(customer.stats?.monthlyAmountCents ?? 0);
  const followStats = customerFollowStats(customer);
  const canEdit = user.role === "SALESPERSON";
  const canTransferCustomer = (user.role === "SUPER_ADMIN" || user.role === "SALES_ADMIN") && customer.status !== "ARCHIVED";
  const activeSalespersonIds = new Set(transferSalespeople.filter((salesperson) => salesperson.active !== false).map((salesperson) => salesperson.id));
  const salespersonNameById = new Map(transferSalespeople.map((salesperson) => [salesperson.id, salesperson.displayName]));
  const transferTargetGroups = activeGroups.filter((group) => group.salespersonId !== customer.salesperson.id && activeSalespersonIds.has(group.salespersonId));

  function transferGroupLabel(group: Group) {
    const salespersonName = group.salesperson?.displayName ?? salespersonNameById.get(group.salespersonId) ?? "未命名销售";
    return `${salespersonName} · ${group.name}`;
  }

  function closeDetail() {
    setDetailOpen(false);
    setEditing(false);
    setTransferring(false);
  }

  async function archiveCustomer() {
    const reason = window.prompt("请输入设为无效的原因", customer.archivedReason || "拉黑，不再跟单");
    if (reason === null) return;
    if (!doubleConfirm(`确认把客户“${displayName(customer)}”设为无效？历史业绩会保留，但默认列表和录入下拉框会隐藏。`, "再次确认设为无效客户。")) return;
    await mutate("/api/customers", "PATCH", {
      id: customer.id,
      version: customer.version,
      status: "ARCHIVED",
      archivedReason: reason,
    }, "客户已设为无效");
  }

  async function restoreCustomer() {
    if (!doubleConfirm(`确认恢复客户“${displayName(customer)}”？恢复后可继续录入购买。`, "再次确认恢复该客户。")) return;
    await mutate("/api/customers", "PATCH", {
      id: customer.id,
      version: customer.version,
      status: "ACTIVE",
    }, "客户已恢复");
  }

  async function hardDeleteCustomer() {
    const activePurchaseCount = customer.stats?.activePurchaseCount ?? 0;
    const hasActivePerformance = activePurchaseCount > 0 || amount > 0n;
    const performanceMode = hasActivePerformance
      ? window.prompt(
          `客户“${displayName(customer)}”有 ${activePurchaseCount} 条业绩，累计 ${yuan(amount)}。\n输入 1：彻底删除客户，保留业绩\n输入 2：彻底删除客户，并清空该客户业绩`,
          "1",
        )
      : "1";
    if (performanceMode === null) return;
    const normalizedMode = performanceMode.trim();
    if (normalizedMode !== "1" && normalizedMode !== "2") {
      window.alert("请输入 1 或 2。");
      return;
    }
    const clearPerformance = normalizedMode === "2";
    const firstConfirm = clearPerformance
      ? `确认彻底删除无效客户“${displayName(customer)}”，并清空该客户全部业绩？`
      : `确认彻底删除无效客户“${displayName(customer)}”，并保留该客户历史业绩？`;
    const secondConfirm = clearPerformance
      ? "再次确认：该客户的有效入金会全部作废，业绩、跟单率、提成统计都会扣除。"
      : "再次确认：客户会从客户管理消失，但历史业绩仍保留在统计里。";
    if (!doubleConfirm(firstConfirm, secondConfirm)) return;
    await mutate("/api/customers", "DELETE", {
      id: customer.id,
      performanceMode: clearPerformance ? "CLEAR" : "KEEP",
    }, clearPerformance ? "客户已彻底删除，业绩已清空" : "客户已彻底删除，业绩已保留");
  }

  async function toggleCustomerStatus() {
    const nextStatus = customer.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const actionText = nextStatus === "PAUSED" ? "暂停" : "恢复";
    if (!doubleConfirm(`确认${actionText}客户“${displayName(customer)}”？`, `再次确认${actionText}该客户。`)) return;
    await mutate("/api/customers", "PATCH", { id: customer.id, version: customer.version, status: nextStatus }, nextStatus === "PAUSED" ? "客户已暂停" : "客户已恢复");
  }

  async function transferCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const targetGroupId = String(form.get("targetGroupId") ?? "");
    const targetGroup = transferTargetGroups.find((group) => group.id === targetGroupId);
    if (!targetGroup) {
      window.alert("请选择要接收该客户的客户群");
      return;
    }
    const targetSalespersonName = targetGroup.salesperson?.displayName ?? salespersonNameById.get(targetGroup.salespersonId) ?? "目标销售";
    const targetLabel = `${targetSalespersonName} · ${targetGroup.name}`;
    const activePurchaseCount = customer.stats?.activePurchaseCount ?? 0;
    const hasActivePerformance = activePurchaseCount > 0 || amount > 0n;
    if (!hasActivePerformance) {
      if (!doubleConfirm(
        `确认把客户“${displayName(customer)}”转到“${targetLabel}”？`,
        "再次确认：该客户没有有效业绩，会直接转移到目标客户群。",
      )) return;
      const result = await mutate("/api/customers/transfer", "POST", {
        customerId: customer.id,
        targetGroupId,
        performanceMode: "KEEP",
      }, "客户已转移");
      if (result) {
        setTransferring(false);
        closeDetail();
        window.alert(`客户已转移到“${targetLabel}”。`);
      }
      return;
    }
    const performanceChoice = hasActivePerformance
      ? window.prompt(
          `客户“${displayName(customer)}”有 ${activePurchaseCount} 条业绩，累计 ${yuan(amount)}。\n输入 1：客户转到“${targetLabel}”，业绩保留在原销售\n输入 2：客户和历史业绩一起转到“${targetLabel}”`,
          "1",
        )
      : "1";
    if (performanceChoice === null) return;
    const normalizedChoice = performanceChoice.trim();
    if (normalizedChoice !== "1" && normalizedChoice !== "2") {
      window.alert("请输入 1 或 2。");
      return;
    }
    const transferPerformance = normalizedChoice === "2";
    const firstConfirm = transferPerformance
      ? `确认把客户“${displayName(customer)}”和历史业绩一起转到“${targetLabel}”？`
      : `确认把客户“${displayName(customer)}”转到“${targetLabel}”，历史业绩仍归原销售？`;
    const secondConfirm = transferPerformance
      ? "再次确认：该客户历史入金会改归目标销售，原销售业绩、提成统计会扣除。"
      : "再次确认：客户详情仍能看到历史入金，但旧业绩、提成仍归原销售。";
    if (!doubleConfirm(firstConfirm, secondConfirm)) return;
    const result = await mutate("/api/customers/transfer", "POST", {
      customerId: customer.id,
      targetGroupId,
      performanceMode: transferPerformance ? "TRANSFER" : "KEEP",
    }, "客户已转移");
    if (result) {
      setTransferring(false);
      closeDetail();
      window.alert(`客户已转移到“${targetLabel}”。`);
    }
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    let wechatQrUrl: string | undefined;
    let alipayQrUrl: string | undefined;
    try {
      wechatQrUrl = form.get("clearWechatQr") === "on" ? "" : await imageFromForm(form, "wechatQrFile", "微信收款码");
      alipayQrUrl = form.get("clearAlipayQr") === "on" ? "" : await imageFromForm(form, "alipayQrFile", "支付宝收款码");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "图片读取失败");
      return;
    }
    const payload: CustomerPayload = {
      name: form.get("name"),
      remarkName: form.get("remarkName"),
      phone: String(form.get("phone") ?? "").trim(),
      wechat: String(form.get("wechat") ?? "").trim(),
      groupId: customer.status === "ARCHIVED" ? undefined : form.get("groupId"),
      acquiredAt: form.get("acquiredAt"),
      note: form.get("note"),
      ...(wechatQrUrl !== undefined ? { wechatQrUrl } : {}),
      ...(alipayQrUrl !== undefined ? { alipayQrUrl } : {}),
    };
    const saved = await mutateCustomerWithContactCheck({
      mutate,
      method: "PATCH",
      payload: { id: customer.id, version: customer.version, ...payload },
      success: "客户信息已保存",
      action: "保存",
    });
    if (saved) setEditing(false);
  }

  return (
    <>
    <article
      className={`customer-card ${customer.status.toLowerCase()}${focused ? " focused" : ""}`}
      data-customer-id={customer.id}
      role="button"
      tabIndex={0}
      onClick={() => setDetailOpen(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          setDetailOpen(true);
        }
      }}
    >
      <div className="customer-main">
        <div>
          <strong>{displayName(customer)}</strong>
          <span>
            {customer.remarkName ? `原昵称：${customer.name} · ` : ""}
            {customer.salesperson.displayName} · {customer.group.name}
          </span>
        </div>
        <div className="mini-metrics">
          <span>30日跟单率 <b>{followStats.rate}%</b><em>统计{followStats.denominatorDays}天</em></span>
          <span>今日总额 <b>{yuan(todayAmount)}</b></span>
          <span>当月金额 <b>{yuan(monthlyAmount)}</b></span>
          <span>累计金额 <b>{yuan(amount)}</b></span>
        </div>
      </div>
      {!canEdit && (
        <div className="customer-actions">
          <button className="button small" onClick={(event) => { event.stopPropagation(); onViewTrend(customer.id); }}>走势</button>
          <span className={`status-tag ${customer.status.toLowerCase()}`}>{statusText(customer.status)}</span>
        </div>
      )}
    </article>
    {detailOpen && (
      <div className="modal-backdrop" onClick={closeDetail}>
        <div className="customer-detail-modal" onClick={(event) => event.stopPropagation()}>
          <div className="panel-head customer-detail-head">
            <div>
              <span className="eyebrow">客户详情</span>
              <h2>{displayName(customer)}</h2>
              <small className="muted">{customer.salesperson.displayName} · {customer.group.name}</small>
            </div>
            <div className="detail-actions">
              {!editing && <button className="button small" onClick={() => { closeDetail(); onViewTrend(customer.id); }}>走势</button>}
              {canEdit && !editing && <button className="button small primary" onClick={() => setEditing(true)}>编辑客户信息</button>}
              {canEdit && !editing && customer.status !== "ARCHIVED" && <button className="button small ghost" type="button" onClick={() => void toggleCustomerStatus()}>{customer.status === "ACTIVE" ? "暂停客户" : "恢复客户"}</button>}
              {canEdit && !editing && customer.status === "ARCHIVED" && <button className="button small ghost" type="button" onClick={() => void restoreCustomer()}>恢复客户</button>}
              {canEdit && !editing && customer.status === "ARCHIVED" && <button className="button small danger" type="button" onClick={() => void hardDeleteCustomer()}>彻底删除</button>}
              {canEdit && !editing && customer.status !== "ARCHIVED" && <button className="button small danger" type="button" onClick={() => void archiveCustomer()}>删除/设为无效</button>}
              {canTransferCustomer && !editing && <button className="button small ghost" type="button" disabled={!transferTargetGroups.length} onClick={() => setTransferring((value) => !value)}>转移客户</button>}
              <button className="button small ghost" onClick={closeDetail}>关闭</button>
            </div>
          </div>

          {!editing ? (
            <div className="customer-detail-body">
              <div className="customer-detail-profile">
                <div>
                  <strong>{displayName(customer)}</strong>
                  <span className={`status-tag ${customer.status.toLowerCase()}`}>{statusText(customer.status)}</span>
                </div>
              </div>
              <div className="detail-grid">
                <span><em>客户昵称/账号</em><b>{customer.name || "-"}</b></span>
                <span><em>备注名称</em><b>{customer.remarkName || "-"}</b></span>
                <span><em>销售</em><b>{customer.salesperson.displayName}</b></span>
                <span><em>客户群</em><b>{customer.group.name}</b></span>
                <span><em>手机号</em><b>{customer.phone || "-"}</b></span>
                <span><em>微信号</em><b>{customer.wechat || "-"}</b></span>
                <span><em>获取时间</em><b>{dateOnly(customer.acquiredAt) || "-"}</b></span>
                <span><em>状态</em><b>{statusText(customer.status)}</b></span>
                <span><em>30日跟单率</em><b>{followStats.rate}% · 统计{followStats.denominatorDays}天</b></span>
                <span><em>今日总额</em><b>{yuan(todayAmount)}</b></span>
                <span><em>当月金额</em><b>{yuan(monthlyAmount)}</b></span>
                <span><em>累计金额</em><b>{yuan(amount)}</b></span>
                <span><em>购买记录</em><b>{customer.stats?.activePurchaseCount ?? 0} 条</b></span>
              </div>
              <div className="detail-note"><span>注意事项备注</span><p>{customer.note || "暂无备注"}</p></div>
              {customer.archivedReason && <div className="detail-note danger-text"><span>无效原因</span><p>{customer.archivedReason}{customer.archivedAt ? ` · ${dateOnly(customer.archivedAt)}` : ""}</p></div>}
              {transferring && (
                <form className="inline-form inset" onSubmit={(event) => void transferCustomer(event)}>
                  <select className="select" name="targetGroupId" defaultValue="" required>
                    <option value="">选择接收销售的客户群</option>
                    {transferTargetGroups.map((group) => <option key={group.id} value={group.id}>{transferGroupLabel(group)}</option>)}
                  </select>
                  <button className="button small primary" disabled={!transferTargetGroups.length}>确认转移</button>
                  <button className="button small ghost" type="button" onClick={() => setTransferring(false)}>取消</button>
                </form>
              )}
              <div className="detail-qr-grid">
                <div><span>微信收款码</span>{customer.wechatQrUrl ? <img src={customer.wechatQrUrl} alt={`${displayName(customer)}微信收款码`} /> : <em>未上传</em>}</div>
                <div><span>支付宝收款码</span>{customer.alipayQrUrl ? <img src={customer.alipayQrUrl} alt={`${displayName(customer)}支付宝收款码`} /> : <em>未上传</em>}</div>
              </div>
            </div>
          ) : (
            <form className="form-grid inset" onSubmit={(event) => void saveCustomer(event)}>
              <label>客户昵称/账号<input className="input" name="name" defaultValue={customer.name} required /></label>
              <label>备注名称<input className="input" name="remarkName" defaultValue={customer.remarkName ?? ""} placeholder="例如真实称呼或好记名称" /></label>
              <label>所属群<select className="select" name="groupId" defaultValue={customer.group.id} disabled={customer.status === "ARCHIVED"}>{activeGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
              <label>获取时间<input className="input" type="date" name="acquiredAt" defaultValue={dateOnly(customer.acquiredAt)} /></label>
              <label>手机号<input className="input" name="phone" defaultValue={customer.phone ?? ""} /></label>
              <label>微信号<input className="input" name="wechat" defaultValue={customer.wechat ?? ""} /></label>
              <label className="full">微信收款码<input className="input" type="file" name="wechatQrFile" accept="image/*" /></label>
              {customer.wechatQrUrl && <label className="checkline full"><input type="checkbox" name="clearWechatQr" /> 清除微信收款码</label>}
              <label className="full">支付宝收款码<input className="input" type="file" name="alipayQrFile" accept="image/*" /></label>
              {customer.alipayQrUrl && <label className="checkline full"><input type="checkbox" name="clearAlipayQr" /> 清除支付宝收款码</label>}
              <label className="full">注意事项备注<textarea className="input note-area" name="note" defaultValue={customer.note ?? ""} maxLength={1000} placeholder="例如：偏好、禁忌、维护重点" /></label>
              <div className="form-actions full">
                <button className="button primary">保存客户信息</button>
                <button className="button ghost" type="button" onClick={() => setEditing(false)}>取消</button>
              </div>
            </form>
          )}
        </div>
      </div>
    )}
    </>
  );
}

function GroupPanel({
  group,
  groupCustomers,
  allCustomers,
  activeGroups,
  user,
  mutate,
  onViewTrend,
  showArchived,
  transferSalespeople,
  open,
  onOpenChange,
  focusCustomerId,
}: {
  group: Group;
  groupCustomers: Customer[];
  allCustomers: Customer[];
  activeGroups: Group[];
  user: PortalUser;
  mutate: (...args: any[]) => Promise<any>;
  onViewTrend: (customerId: string) => void;
  showArchived: boolean;
  transferSalespeople: TransferSalesperson[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  focusCustomerId?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [confirmingHardDelete, setConfirmingHardDelete] = useState(false);
  const effectiveCount = allCustomers.filter((customer) => customer.group.id === group.id && customer.status !== "ARCHIVED").length;
  const allGroupCustomerCount = group._count?.customers ?? allCustomers.filter((customer) => customer.group.id === group.id).length;
  const canTransferGroup = user.role === "SUPER_ADMIN" || user.role === "SALES_ADMIN";
  const transferTargets = transferSalespeople.filter((salesperson) => salesperson.active !== false && salesperson.id !== group.salespersonId);
  const isNormalGroupInArchivedCustomerView = showArchived && group.status !== "ARCHIVED";

  async function archiveGroup() {
    if (!doubleConfirm(`确认把“${group.name}”设为无效客户群？群内 ${effectiveCount} 个有效客户也会设为无效，历史业绩和提成不会删除。`, "再次确认设为无效客户群。")) return;
    await mutate("/api/groups", "PATCH", {
      id: group.id,
      version: group.version,
      status: "ARCHIVED",
      archiveCustomers: true,
      archivedReason: "客户群已设为无效",
    }, "客户群已设为无效");
  }

  async function restoreGroup() {
    if (!doubleConfirm(`确认恢复客户群“${group.name}”？客户需要单独恢复。`, "再次确认恢复该客户群。")) return;
    await mutate("/api/groups", "PATCH", {
      id: group.id,
      version: group.version,
      status: "ACTIVE",
    }, "客户群已恢复");
  }

  async function hardDeleteGroup() {
    const result = await mutate("/api/groups", "DELETE", { id: group.id }, "客户群已彻底删除");
    if (result) setConfirmingHardDelete(false);
  }

  async function transferGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const targetSalespersonId = String(form.get("targetSalespersonId") ?? "");
    const target = transferTargets.find((salesperson) => salesperson.id === targetSalespersonId);
    if (!target) {
      window.alert("请选择要接收该客户群的销售");
      return;
    }
    const sourceName = group.salesperson?.displayName ?? "原销售";
    if (!doubleConfirm(
      `确认把客户群“${group.name}”及群内 ${allGroupCustomerCount} 个客户从“${sourceName}”转移给“${target.displayName}”？`,
      "再次确认：历史业绩和提成仍归原销售，转移后新入金才归目标销售。",
    )) return;
    const result = await mutate("/api/groups/transfer", "POST", {
      groupId: group.id,
      targetSalespersonId,
    }, "客户群已转移");
    if (result) {
      setTransferring(false);
      window.alert(`客户群已转移给“${target.displayName}”。最终群名：${result.finalGroupName ?? group.name}，客户数：${result.customerCount ?? allGroupCustomerCount}`);
    }
  }

  return (
    <details
      className={`panel group-panel ${group.status.toLowerCase()}`}
      key={group.id}
      data-group-id={group.id}
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
    >
      <summary><span>{group.name}{group.status === "ARCHIVED" ? "（无效）" : ""}</span><small>{group.salesperson?.displayName ? `${group.salesperson.displayName} · ` : ""}{groupCustomers.length} 位客户</small></summary>
      {user.role === "SALESPERSON" && (isNormalGroupInArchivedCustomerView ? (
        <div className="group-actions">
          <span className="group-context-note">正常群，仅展示该群无效客户</span>
        </div>
      ) : (
        <div className="group-actions">
          {editing ? (
            <form className="inline-form inset" onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const saved = await mutate("/api/groups", "PATCH", { id: group.id, version: group.version, name: form.get("name") }, "客户群已保存");
              if (saved) setEditing(false);
            }}>
              <input className="input" name="name" defaultValue={group.name} required />
              <button className="button small">保存群名</button>
              <button className="button small ghost" type="button" onClick={() => setEditing(false)}>取消</button>
            </form>
          ) : (
            <button className="button small ghost" type="button" onClick={() => setEditing(true)}>编辑群信息</button>
          )}
          {group.status === "ARCHIVED" ? (
            <>
              <button className="button small ghost" type="button" onClick={() => void restoreGroup()}>恢复群</button>
              <button className="button small danger" type="button" onClick={() => setConfirmingHardDelete(true)}>彻底删除群</button>
            </>
          ) : (
            <button className="button small danger" type="button" onClick={() => void archiveGroup()}>删除/设为无效群</button>
          )}
        </div>
      ))}
      {confirmingHardDelete && (
        <div className="modal-backdrop" onClick={() => setConfirmingHardDelete(false)}>
          <div className="customer-detail-modal confirm-modal" onClick={(event) => event.stopPropagation()}>
            <div className="panel-head customer-detail-head">
              <div>
                <span className="eyebrow">二次确认</span>
                <h2>彻底删除客户群</h2>
              </div>
              <button className="button small ghost" type="button" onClick={() => setConfirmingHardDelete(false)}>关闭</button>
            </div>
            <div className="confirm-copy">
              <strong>{group.name}</strong>
              <p>只有没有客户历史业绩、入金和审批记录的无效群才能彻底删除。删除后不能恢复。</p>
            </div>
            <div className="form-actions full">
              <button className="button ghost" type="button" onClick={() => setConfirmingHardDelete(false)}>取消</button>
              <button className="button danger" type="button" onClick={() => void hardDeleteGroup()}>确认彻底删除</button>
            </div>
          </div>
        </div>
      )}
      {canTransferGroup && !isNormalGroupInArchivedCustomerView && (
        <div className="group-actions">
          {transferring ? (
            <form className="inline-form inset" onSubmit={(event) => void transferGroup(event)}>
              <select className="select" name="targetSalespersonId" defaultValue="" required>
                <option value="">选择接收销售</option>
                {transferTargets.map((salesperson) => <option key={salesperson.id} value={salesperson.id}>{salesperson.displayName}{salesperson.username ? ` · ${salesperson.username}` : ""}</option>)}
              </select>
              <button className="button small primary" disabled={!transferTargets.length}>确认转移</button>
              <button className="button small ghost" type="button" onClick={() => setTransferring(false)}>取消</button>
            </form>
          ) : (
            <button className="button small ghost" type="button" disabled={!transferTargets.length} onClick={() => setTransferring(true)}>转移群</button>
          )}
        </div>
      )}
      <div className="customer-grid nested">
        {groupCustomers.map((customer) => (
          <CustomerCard key={customer.id} customer={customer} activeGroups={activeGroups} user={user} mutate={mutate} onViewTrend={onViewTrend} transferSalespeople={transferSalespeople} focused={customer.id === focusCustomerId} />
        ))}
        {!groupCustomers.length && <p className="muted">{showArchived ? "该群暂无无效客户。" : "该群暂无客户。"}</p>}
      </div>
    </details>
  );
}

export function CustomersTab({ portal, user, groups, customers, mutate, onViewTrend, transferSalespeople, viewState, onViewStateChange }: {
  portal: string;
  user: PortalUser;
  groups: Group[];
  customers: Customer[];
  mutate: (...args: any[]) => Promise<any>;
  onViewTrend: (customerId: string) => void;
  transferSalespeople?: TransferSalesperson[];
  viewState?: CustomersViewState;
  onViewStateChange?: (state: CustomersViewState) => void;
}) {
  const [localViewState, setLocalViewState] = useState<CustomersViewState>({ search: "", showArchived: false });
  const [openGroupIds, setOpenGroupIds] = useState<Set<string>>(() => new Set());
  const [openSalespersonIds, setOpenSalespersonIds] = useState<Set<string>>(() => new Set());
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [followMetricSummaries, setFollowMetricSummaries] = useState<Partial<Record<FollowMetricType, FollowMetricResponse>>>({});
  const [followMetricCustomers, setFollowMetricCustomers] = useState<Partial<Record<FollowMetricType, Record<string, FollowMetricCustomer[]>>>>({});
  const [activeFollowMetricType, setActiveFollowMetricType] = useState<FollowMetricType | null>(null);
  const [followMetricLoading, setFollowMetricLoading] = useState(false);
  const [followMetricLoadingGroupId, setFollowMetricLoadingGroupId] = useState("");
  const [followMetricError, setFollowMetricError] = useState("");
  const lastScrolledFocus = useRef("");
  const effectiveViewState = viewState ?? localViewState;
  const search = effectiveViewState.search;
  const showArchived = effectiveViewState.showArchived;
  const focusCustomerId = effectiveViewState.focusCustomerId;
  const focusGroupId = effectiveViewState.focusGroupId;
  const focusSalespersonId = effectiveViewState.focusSalespersonId;
  const activeGroups = useMemo(() => groups.filter((group) => group.status === "ACTIVE"), [groups]);
  const effectiveGroups = useMemo(() => groups.filter((group) => group.status !== "ARCHIVED"), [groups]);
  const archivedGroups = useMemo(() => groups.filter((group) => group.status === "ARCHIVED"), [groups]);
  const effectiveCustomers = useMemo(() => customers.filter((customer) => customer.status !== "ARCHIVED"), [customers]);
  const archivedCustomers = useMemo(() => customers.filter((customer) => customer.status === "ARCHIVED"), [customers]);
  const monthlyOrderPersonTimes = useMemo(
    () => effectiveCustomers.reduce((total, customer) => total + (customer.stats?.monthlyOrderDays ?? 0), 0),
    [effectiveCustomers],
  );
  const activeTransferSalespeople = useMemo(() => transferSalespeople?.filter((salesperson) => salesperson.active !== false) ?? [], [transferSalespeople]);
  const monthlyStats = useMemo(() => {
    const start = monthStartKey();
    return {
      activeCustomers: effectiveCustomers.filter((customer) => customer.createdAt && dateOnly(customer.createdAt) >= start).length,
      archivedCustomers: archivedCustomers.filter((customer) => customer.archivedAt && dateOnly(customer.archivedAt) >= start).length,
      activeGroups: effectiveGroups.filter((group) => group.createdAt && dateOnly(group.createdAt) >= start).length,
      archivedGroups: archivedGroups.filter((group) => group.archivedAt && dateOnly(group.archivedAt) >= start).length,
    };
  }, [archivedCustomers, archivedGroups, effectiveCustomers, effectiveGroups]);

  const customerSalespersonNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const customer of customers) {
      if (!map.has(customer.salesperson.id)) map.set(customer.salesperson.id, customer.salesperson.displayName);
    }
    return map;
  }, [customers]);

  const grouped = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const entries = groups
      .filter((group) => showArchived ? true : group.status !== "ARCHIVED")
      .map((group) => ({ group, customers: [] as Customer[] }));
    const entryMap = new Map(entries.map((entry) => [entry.group.id, entry]));

    for (const customer of customers) {
      const entry = entryMap.get(customer.group.id);
      if (!entry) continue;
      if (showArchived ? customer.status !== "ARCHIVED" : customer.status === "ARCHIVED") continue;
      if (!showArchived && customer.group.status === "ARCHIVED") continue;
      if (keyword) {
        const matched = [customer.name, customer.remarkName, customer.phone, customer.wechat, customer.note, customer.archivedReason, customer.salesperson.displayName]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(keyword));
        if (!matched) continue;
      }
      entry.customers.push(customer);
    }

    return entries.filter((entry) => showArchived
      ? entry.group.status === "ARCHIVED" || entry.customers.length > 0 || Boolean(search)
      : entry.customers.length > 0 || !search);
  }, [groups, customers, search, showArchived]);

  const salesBuckets = useMemo(() => {
    const map = new Map<string, { id: string; name: string; groups: Array<{ group: Group; customers: Customer[] }> }>();
    for (const entry of grouped) {
      const salespersonId = entry.group.salespersonId;
      const salespersonName = entry.group.salesperson?.displayName
        ?? customerSalespersonNameById.get(salespersonId)
        ?? "未命名销售";
      const bucket = map.get(salespersonId) ?? { id: salespersonId, name: salespersonName, groups: [] };
      bucket.groups.push(entry);
      map.set(salespersonId, bucket);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }, [customerSalespersonNameById, grouped]);

  function updateViewState(next: Partial<CustomersViewState>) {
    const merged = {
      ...effectiveViewState,
      focusCustomerId: undefined,
      focusGroupId: undefined,
      focusSalespersonId: undefined,
      focusToken: undefined,
      ...next,
    };
    if (onViewStateChange) onViewStateChange(merged);
    else setLocalViewState(merged);
  }

  function setGroupOpen(groupId: string, open: boolean) {
    setOpenGroupIds((current) => {
      const next = new Set(current);
      if (open) next.add(groupId);
      else next.delete(groupId);
      return next;
    });
  }

  function setSalespersonOpen(salespersonId: string, open: boolean) {
    setOpenSalespersonIds((current) => {
      const next = new Set(current);
      if (open) next.add(salespersonId);
      else next.delete(salespersonId);
      return next;
    });
  }

  useEffect(() => {
    if (!focusCustomerId && !focusGroupId && !focusSalespersonId) return;
    if (focusGroupId) setGroupOpen(focusGroupId, true);
    if (focusSalespersonId) setSalespersonOpen(focusSalespersonId, true);
    if (!focusCustomerId) return;
    const focusKey = `${focusCustomerId}:${effectiveViewState.focusToken ?? ""}`;
    if (lastScrolledFocus.current === focusKey) return;
    const timer = window.setTimeout(() => {
      const target = Array.from(document.querySelectorAll<HTMLElement>("[data-customer-id]"))
        .find((element) => element.dataset.customerId === focusCustomerId);
      if (!target) return;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.focus({ preventScroll: true });
      lastScrolledFocus.current = focusKey;
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    effectiveViewState.focusToken,
    focusCustomerId,
    focusGroupId,
    focusSalespersonId,
    grouped.length,
    salesBuckets.length,
  ]);

  useEffect(() => {
    let cancelled = false;
    async function loadFollowMetricSummaries() {
      setFollowMetricError("");
      try {
        const results = await Promise.all(followMetricDefinitions.map((definition) => (
          portalFetch<FollowMetricResponse>(portal, `/api/follow-metrics/no-follow?type=${definition.type}`)
        )));
        if (cancelled) return;
        const next: Partial<Record<FollowMetricType, FollowMetricResponse>> = {};
        for (const result of results) next[result.type] = result;
        setFollowMetricSummaries(next);
        setFollowMetricCustomers({});
      } catch (cause) {
        if (!cancelled) setFollowMetricError(cause instanceof Error ? cause.message : "加载跟单统计失败");
      }
    }
    void loadFollowMetricSummaries();
    return () => {
      cancelled = true;
    };
  }, [portal]);

  async function openFollowMetric(type: FollowMetricType) {
    setActiveFollowMetricType(type);
    setFollowMetricError("");
    if (followMetricSummaries[type]) return;
    setFollowMetricLoading(true);
    try {
      const data = await portalFetch<FollowMetricResponse>(portal, `/api/follow-metrics/no-follow?type=${type}`);
      setFollowMetricSummaries((current) => ({ ...current, [type]: data }));
    } catch (cause) {
      setFollowMetricError(cause instanceof Error ? cause.message : "加载跟单统计失败");
    } finally {
      setFollowMetricLoading(false);
    }
  }

  async function loadFollowMetricGroup(type: FollowMetricType, groupId: string) {
    if (followMetricCustomers[type]?.[groupId]) return;
    setFollowMetricError("");
    setFollowMetricLoadingGroupId(groupId);
    try {
      const data = await portalFetch<FollowMetricResponse>(portal, `/api/follow-metrics/no-follow?type=${type}&mode=customers&groupId=${encodeURIComponent(groupId)}`);
      setFollowMetricCustomers((current) => ({
        ...current,
        [type]: {
          ...(current[type] ?? {}),
          [groupId]: data.customers ?? [],
        },
      }));
    } catch (cause) {
      setFollowMetricError(cause instanceof Error ? cause.message : "加载客户失败");
    } finally {
      setFollowMetricLoadingGroupId("");
    }
  }

  async function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    if (await mutate("/api/groups", "POST", { name: form.get("name") }, "客户群已新增")) {
      element.reset();
      setCreatingGroup(false);
    }
  }

  async function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    let wechatQrUrl: string | undefined;
    let alipayQrUrl: string | undefined;
    try {
      wechatQrUrl = await imageFromForm(form, "wechatQrFile", "微信收款码");
      alipayQrUrl = await imageFromForm(form, "alipayQrFile", "支付宝收款码");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "图片读取失败");
      return;
    }
    const payload: CustomerPayload = {
      name: form.get("name"),
      remarkName: form.get("remarkName"),
      phone: String(form.get("phone") ?? "").trim(),
      wechat: String(form.get("wechat") ?? "").trim(),
      groupId: form.get("groupId"),
      acquiredAt: form.get("acquiredAt"),
      note: form.get("note"),
      wechatQrUrl,
      alipayQrUrl,
    };
    if (await mutateCustomerWithContactCheck({ mutate, method: "POST", payload, success: "客户已新增", action: "新增" })) {
      element.reset();
      setCreatingCustomer(false);
    }
  }

  return (
    <section className="section-stack">
      <div className="title-row">
        <div><span className="eyebrow">客户资产</span><h1>客户与群</h1></div>
        <div className="title-actions">
          <div className="customer-view-toggle" role="group" aria-label="客户状态筛选">
            <button className={!showArchived ? "active" : ""} type="button" onClick={() => updateViewState({ showArchived: false })}>正常客户 {effectiveCustomers.length}</button>
            <button className={showArchived ? "active" : ""} type="button" onClick={() => updateViewState({ showArchived: true })}>无效客户 {archivedCustomers.length}</button>
          </div>
        </div>
      </div>

      <div className="metric-grid compact-metrics">
        <article className="metric"><span>有效客户</span><strong>{effectiveCustomers.length}</strong><small>当前仍在管理</small></article>
        <article className="metric warn"><span>无效客户</span><strong>{archivedCustomers.length}</strong><small>历史业绩保留</small></article>
        <article className="metric"><span>本月新增有效客户</span><strong>{monthlyStats.activeCustomers}</strong><small>本月创建且仍有效</small></article>
        <article className="metric warn"><span>本月新增无效客户</span><strong>{monthlyStats.archivedCustomers}</strong><small>本月设为无效</small></article>
        <article className="metric"><span>有效群</span><strong>{effectiveGroups.length}</strong><small>当前仍在管理</small></article>
        <article className="metric warn"><span>无效群</span><strong>{archivedGroups.length}</strong><small>历史业绩保留</small></article>
        <article className="metric"><span>本月新增有效群</span><strong>{monthlyStats.activeGroups}</strong><small>本月创建且仍有效</small></article>
        <article className="metric warn"><span>本月新增无效群</span><strong>{monthlyStats.archivedGroups}</strong><small>本月设为无效</small></article>
      </div>

      <section className="panel follow-metrics-panel">
        <div className="panel-head">
          <div>
            <h2>客户跟单统计</h2>
            <p className="muted">点击卡片先按群查看，再展开客户明细。</p>
          </div>
        </div>
        <div className="metric-grid compact-metrics">
          {followMetricDefinitions.slice(0, 3).map((definition) => {
            const summary = followMetricSummaries[definition.type];
            return (
              <button
                className={`metric metric-button ${definition.tone === "warn" ? "warn" : ""}`}
                key={definition.type}
                type="button"
                onClick={() => void openFollowMetric(definition.type)}
              >
                <span>{definition.title}</span>
                <strong>{summary?.count ?? 0}</strong>
                <small>{definition.hint}</small>
              </button>
            );
          })}
          <article className="metric">
            <span>当月累计下单人次</span>
            <strong>{monthlyOrderPersonTimes}</strong>
            <small>按客户每日1次</small>
          </article>
          {followMetricDefinitions.slice(3).map((definition) => {
            const summary = followMetricSummaries[definition.type];
            return (
              <button
                className={`metric metric-button ${definition.tone === "warn" ? "warn" : ""}`}
                key={definition.type}
                type="button"
                onClick={() => void openFollowMetric(definition.type)}
              >
                <span>{definition.title}</span>
                <strong>{summary?.count ?? 0}</strong>
                <small>{definition.hint}</small>
              </button>
            );
          })}
        </div>
        {followMetricError && !activeFollowMetricType && <p className="muted danger-text">{followMetricError}</p>}
      </section>

      {activeFollowMetricType && (
        <div className="modal-backdrop" onClick={() => setActiveFollowMetricType(null)}>
          <div className="customer-detail-modal no-follow-modal" onClick={(event) => event.stopPropagation()}>
            <div className="customer-detail-head">
              <div>
                <span className="eyebrow">客户跟进</span>
                <h2>{followMetricTitle(activeFollowMetricType)}</h2>
                <small className="muted">默认按群汇总，展开某个群后才加载客户。</small>
              </div>
              <button className="button small ghost" type="button" onClick={() => setActiveFollowMetricType(null)}>关闭</button>
            </div>
            <div className="no-follow-list">
              {followMetricLoading && <div className="empty">正在加载客户群...</div>}
              {followMetricError && <div className="empty">{followMetricError}</div>}
              {!followMetricLoading && (followMetricSummaries[activeFollowMetricType]?.groups ?? []).map((group) => {
                const metricCustomers = followMetricCustomers[activeFollowMetricType]?.[group.groupId];
                return (
                  <details className="no-follow-group" key={group.groupId} onToggle={(event) => {
                    if (event.currentTarget.open) void loadFollowMetricGroup(activeFollowMetricType, group.groupId);
                  }}>
                    <summary>
                      <span>{user.role === "SALESPERSON" ? group.groupName : `${group.salespersonName} · ${group.groupName}`}</span>
                      <b>{group.count} 人</b>
                    </summary>
                    <div className="simple-list">
                      {followMetricLoadingGroupId === group.groupId && <div className="empty">正在加载客户...</div>}
                      {metricCustomers?.map((customer) => (
                        <div key={customer.customerId}>
                          <div>
                            <strong>{customer.customerName}</strong>
                            <span>{customer.lastFollowDate ? `上次跟单 ${customer.lastFollowDate}` : "从未跟单"}</span>
                          </div>
                          <div className="row-actions">
                            {customer.lastFollowDate ? <b>{yuan(customer.lastAmountCents)}</b> : <b>-</b>}
                            {BigInt(customer.lastSpecialTicketAmountCents ?? "0") > 0n && <span>含特殊 {yuan(customer.lastSpecialTicketAmountCents)}</span>}
                          </div>
                        </div>
                      ))}
                      {metricCustomers && !metricCustomers.length && <div className="empty">该群暂无客户</div>}
                    </div>
                  </details>
                );
              })}
              {!followMetricLoading && !(followMetricSummaries[activeFollowMetricType]?.groups ?? []).length && <div className="empty">{followMetricEmptyText(activeFollowMetricType)}</div>}
            </div>
          </div>
        </div>
      )}

      {user.role === "SALESPERSON" && (
        <div className="action-grid">
          <section className="panel quick-create-panel">
            <div>
              <strong>新增客户群</strong>
              <p className="muted">用弹窗创建客户群，保存后可继续分配客户。</p>
            </div>
            <button className="button primary" type="button" onClick={() => setCreatingGroup(true)}>新增客户群</button>
          </section>
          <section className="panel quick-create-panel">
            <div>
              <strong>新增客户</strong>
              <p className="muted">用弹窗录入客户资料和收款码，不影响当前列表排版。</p>
            </div>
            <button className="button primary" type="button" disabled={!activeGroups.length} onClick={() => setCreatingCustomer(true)}>新增客户</button>
          </section>
        </div>
      )}

      {creatingGroup && (
        <div className="modal-backdrop" onClick={() => setCreatingGroup(false)}>
          <div className="customer-detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="panel-head customer-detail-head">
              <div>
                <span className="eyebrow">新增客户群</span>
                <h2>录入客户群信息</h2>
              </div>
              <button className="button small ghost" type="button" onClick={() => setCreatingGroup(false)}>关闭</button>
            </div>
            <form className="form-grid inset" onSubmit={(event) => void createGroup(event)}>
              <label className="full">客户群名称<input className="input" name="name" placeholder="例如：一群、二群、VIP群" required /></label>
              <div className="form-actions full">
                <button className="button primary">保存客户群</button>
                <button className="button ghost" type="button" onClick={() => setCreatingGroup(false)}>取消</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {creatingCustomer && (
        <div className="modal-backdrop" onClick={() => setCreatingCustomer(false)}>
          <div className="customer-detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="panel-head customer-detail-head">
              <div>
                <span className="eyebrow">新增客户</span>
                <h2>录入客户资料</h2>
              </div>
              <button className="button small ghost" type="button" onClick={() => setCreatingCustomer(false)}>关闭</button>
            </div>
            <form className="form-grid inset" onSubmit={(event) => void createCustomer(event)}>
              <label>客户昵称/账号<input className="input" name="name" required /></label>
              <label>备注名称<input className="input" name="remarkName" placeholder="例如真实称呼或好记名称" /></label>
              <label>所属群<select className="select" name="groupId" required>{activeGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
              <label>获取时间<input className="input" type="date" name="acquiredAt" defaultValue={todayKey()} /></label>
              <label>手机号<input className="input" name="phone" /></label>
              <label>微信号<input className="input" name="wechat" /></label>
              <label className="full">微信收款码<input className="input" type="file" name="wechatQrFile" accept="image/*" /></label>
              <label className="full">支付宝收款码<input className="input" type="file" name="alipayQrFile" accept="image/*" /></label>
              <label className="full">注意事项备注<input className="input" name="note" maxLength={1000} placeholder="例如：偏好、禁忌、维护重点" /></label>
              <div className="form-actions full">
                <button className="button primary" disabled={!activeGroups.length}>保存客户</button>
                <button className="button ghost" type="button" onClick={() => setCreatingCustomer(false)}>取消</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <input className="input search" value={search} onChange={(event) => updateViewState({ search: event.target.value })} placeholder="搜索昵称、备注名称、手机号、微信号、备注、销售" />

      {user.role === "SALESPERSON" ? (
        <div className="group-menu">
          {grouped.map(({ group, customers: groupCustomers }) => (
            <GroupPanel
              key={group.id}
              group={group}
              groupCustomers={groupCustomers}
              allCustomers={customers}
              activeGroups={activeGroups}
              user={user}
              mutate={mutate}
              onViewTrend={onViewTrend}
              showArchived={showArchived}
              transferSalespeople={activeTransferSalespeople}
              open={Boolean(search) || openGroupIds.has(group.id)}
              onOpenChange={(open) => setGroupOpen(group.id, open)}
              focusCustomerId={focusCustomerId}
            />
          ))}
          {!grouped.length && <div className="empty">{showArchived ? "暂无无效客户。" : "暂无客户。"}</div>}
        </div>
      ) : (
        <div className="group-menu">
          {salesBuckets.map((salesperson) => (
            <details
              className="panel group-panel"
              key={salesperson.id}
              data-salesperson-id={salesperson.id}
              open={Boolean(search) || openSalespersonIds.has(salesperson.id)}
              onToggle={(event) => setSalespersonOpen(salesperson.id, event.currentTarget.open)}
            >
              <summary><span>{salesperson.name}</span><small>{salesperson.groups.length} 个群</small></summary>
              <div className="nested-stack">
                {salesperson.groups.map(({ group, customers: groupCustomers }) => (
                  <GroupPanel
                    key={group.id}
                    group={group}
                    groupCustomers={groupCustomers}
                    allCustomers={customers}
                    activeGroups={activeGroups}
                    user={user}
                    mutate={mutate}
                    onViewTrend={onViewTrend}
                    showArchived={showArchived}
                    transferSalespeople={activeTransferSalespeople}
                    open={Boolean(search) || openGroupIds.has(group.id)}
                    onOpenChange={(open) => setGroupOpen(group.id, open)}
                    focusCustomerId={focusCustomerId}
                  />
                ))}
              </div>
            </details>
          ))}
          {!salesBuckets.length && <div className="empty">{showArchived ? "暂无无效客户。" : "暂无客户。"}</div>}
        </div>
      )}
    </section>
  );
}
