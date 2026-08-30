"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { portalFetch } from "@/lib/api-client";
import { MULTI_VARIANT_PLANS_ENABLED } from "@/lib/plan-sessions";
import { planFormFinalScore } from "@/lib/plan-score";
import type { PortalRole, PortalUser } from "./portal-client";

type Plan = {
  id: string;
  businessDate: string;
  sessionKey: string;
  sessionName: string;
  variantKey: string;
  variantName: string;
  sortOrder: number;
  title: string;
  note?: string | null;
  odds?: string | number | null;
  result: "PENDING" | "HIT" | "MISS";
  finalScore?: string | null;
  version: number;
};

type Account = {
  id: string;
  username: string;
  displayName: string;
  role: PortalRole | string;
  portalSlug?: string | null;
  active?: boolean;
};

export type SettingsData = {
  id?: string;
  version?: number;
};

type Props = {
  user: PortalUser;
  portal: string;
  plans: Plan[];
  accounts: Account[];
  settings: SettingsData | null;
  installPrompt: any;
  mutate: (endpoint: string, method: "POST" | "PATCH" | "DELETE", body: unknown, success: string) => Promise<any | false>;
};

type PlanForm = {
  sessionName: string;
  variantName: string;
  title: string;
  odds: string;
  result: "PENDING" | "HIT" | "MISS";
  finalScore: string;
  note: string;
};

function dateOffset(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function today() {
  return dateOffset(0);
}

function yesterday() {
  return dateOffset(-1);
}

function dateOnly(value: string) {
  return value.slice(0, 10);
}

function formFromPlan(plan?: Plan | null, sessionPlan?: Plan | null, variantName = ""): PlanForm {
  const isNewVariant = !plan && Boolean(sessionPlan);
  return {
    sessionName: plan?.sessionName ?? sessionPlan?.sessionName ?? "",
    variantName: plan?.variantName ?? variantName,
    title: plan?.title ?? (isNewVariant ? "" : sessionPlan?.title ?? ""),
    odds: plan?.odds !== null && plan?.odds !== undefined ? String(plan.odds) : "",
    result: plan?.result ?? "PENDING",
    finalScore: planFormFinalScore(plan, sessionPlan, isNewVariant),
    note: plan?.note ?? "",
  };
}

function roleName(role: string) {
  if (role === "SUPER_ADMIN") return "总管理员";
  if (role === "ADMIN") return "次级管理员";
  if (role === "SALES_ADMIN") return "销售管理员";
  if (role === "READONLY_ADMIN") return "只读管理员";
  if (role === "SALESPERSON") return "销售";
  return role;
}

function doubleConfirm(first: string, second = "请再次确认。这个操作执行后不能直接撤销。") {
  return window.confirm(first) && window.confirm(second);
}

function canManageSalesAccounts(role: PortalRole) {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "SALES_ADMIN";
}

function canCreateAdminAccounts(role: PortalRole) {
  return role === "SUPER_ADMIN";
}

function canEditPlans(role: PortalRole) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

function sortPlans(plans: Plan[]) {
  return [...plans].sort((a, b) => a.sortOrder - b.sortOrder || a.sessionName.localeCompare(b.sessionName, "zh-CN") || (a.variantKey || "A").localeCompare(b.variantKey || "A"));
}

function PlanEditor({
  label,
  description,
  businessDate,
  plan,
  sessionPlan,
  newVariantKey,
  variantOnly = false,
  showVariantFields = false,
  mutate,
  onSaved,
  onDelete,
  submitText,
}: {
  label: string;
  description: string;
  businessDate: string;
  plan?: Plan | null;
  sessionPlan?: Plan | null;
  newVariantKey?: string;
  variantOnly?: boolean;
  showVariantFields?: boolean;
  mutate: Props["mutate"];
  onSaved?: (plan: Plan) => void;
  onDelete?: () => void;
  submitText?: string;
}) {
  const defaultVariantName = !showVariantFields
    ? ""
    : newVariantKey === "A"
    ? "保守"
    : newVariantKey === "B"
      ? "激进"
      : newVariantKey
        ? `方案${newVariantKey}`
        : "";
  const [form, setForm] = useState<PlanForm>(() => formFromPlan(plan, sessionPlan, defaultVariantName));
  const [dirty, setDirty] = useState(false);
  const lastPlanId = useRef(plan?.id ?? `new:${sessionPlan?.id ?? "session"}:${newVariantKey ?? "A"}`);

  useEffect(() => {
    const nextId = plan?.id ?? `new:${sessionPlan?.id ?? "session"}:${newVariantKey ?? "A"}`;
    if (dirty && lastPlanId.current === nextId) return;
    lastPlanId.current = nextId;
    setDirty(false);
    setForm(formFromPlan(plan, sessionPlan, defaultVariantName));
  }, [defaultVariantName, dirty, newVariantKey, plan, sessionPlan]);

  function update<K extends keyof PlanForm>(key: K, value: PlanForm[K]) {
    setDirty(true);
    setForm((current) => ({ ...current, [key]: value }));
  }

  return (
    <article className="plan-editor-card">
      <div>
        <h3>{label}</h3>
        <p>{description}</p>
      </div>
      <form className="form-grid" onSubmit={async (event) => {
        event.preventDefault();
        const saved = await mutate("/api/plans", plan ? "PATCH" : "POST", {
          ...(plan ? { id: plan.id, version: plan.version } : {}),
          businessDate,
          sessionKey: plan?.sessionKey ?? sessionPlan?.sessionKey,
          sessionName: form.sessionName,
          variantKey: plan?.variantKey ?? newVariantKey,
          ...(showVariantFields ? { variantName: form.variantName } : {}),
          title: form.title,
          note: form.note,
          odds: form.odds,
          result: form.result,
          finalScore: form.result === "PENDING" ? null : form.finalScore,
        }, `${label}已保存`);
        if (saved) {
          setDirty(false);
          if (!plan) setForm(formFromPlan(null, sessionPlan, defaultVariantName));
          onSaved?.(saved as Plan);
        }
      }}>
        {!variantOnly && <label>日期<input className="input" type="date" value={businessDate} readOnly /></label>}
        {!variantOnly && <label>场次名称<input className="input" value={form.sessionName} placeholder={plan ? undefined : "例如 早场 / 晚场"} onChange={(event) => update("sessionName", event.target.value)} required /></label>}
        {showVariantFields && <label>方案类型<input className="input" value={form.variantName} placeholder={newVariantKey === "B" ? "激进" : "保守"} onChange={(event) => update("variantName", event.target.value)} required /></label>}
        <label className={showVariantFields ? undefined : "full"}>赔率<input className="input" type="number" step="0.0001" min="0.0001" value={form.odds} placeholder="可先不填，结算前补上" onChange={(event) => update("odds", event.target.value)} /></label>
        <label className="full">比赛名称<input className="input" value={form.title} onChange={(event) => update("title", event.target.value)} required /></label>
        <div className="plan-result-fields full">
          <label>结果<select className="select" value={form.result} onChange={(event) => {
            const result = event.target.value as PlanForm["result"];
            setDirty(true);
            setForm((current) => ({ ...current, result, finalScore: result === "PENDING" ? "" : current.finalScore }));
          }}>
            <option value="PENDING">待定</option>
            <option value="HIT">红（命中）</option>
            <option value="MISS">黑（未中）</option>
          </select></label>
          <label>备注<input className="input" value={form.note} onChange={(event) => update("note", event.target.value)} /></label>
          <label>最终比分<input className="input" type="text" inputMode="text" maxLength={7} value={form.finalScore} disabled={form.result === "PENDING"} required={form.result !== "PENDING"} placeholder={form.result === "PENDING" ? "待定" : "例如 2:1"} onChange={(event) => update("finalScore", event.target.value)} /></label>
        </div>
        <button className="button primary full">{submitText ?? (plan ? `更新${label}` : `保存${label}`)}</button>
      </form>
      {plan && onDelete && <button className="button danger small" type="button" onClick={onDelete}>删除此方案</button>}
    </article>
  );
}

function PlanDateEditors({
  title,
  description,
  businessDate,
  plans,
  mutate,
  onSaved,
  allowAdd = true,
  allowDelete = allowAdd,
}: {
  title: string;
  description: string;
  businessDate: string;
  plans: Plan[];
  mutate: Props["mutate"];
  onSaved?: (plan: Plan) => void;
  allowAdd?: boolean;
  allowDelete?: boolean;
}) {
  const sorted = sortPlans(plans);
  const sessions = [...new Map(sorted.map((plan) => [plan.sessionKey, sorted.filter((row) => row.sessionKey === plan.sessionKey)])).values()];
  const [addingSession, setAddingSession] = useState(false);
  const [addingVariantSessionKey, setAddingVariantSessionKey] = useState<string | null>(null);
  useEffect(() => {
    setAddingSession(false);
    setAddingVariantSessionKey(null);
  }, [businessDate]);
  const showNewEditor = allowAdd && (sorted.length === 0 || addingSession);
  return (
    <div className="plan-editor-grid">
      {sessions.map((sessionPlans) => {
        const primary = sessionPlans.find((plan) => (plan.variantKey || "A") === "A") ?? sessionPlans[0];
        const showVariantDetails = MULTI_VARIANT_PLANS_ENABLED || sessionPlans.length > 1;
        const usedVariants = new Set(sessionPlans.map((plan) => plan.variantKey || "A"));
        const nextVariantKey = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((key) => !usedVariants.has(key)) ?? `V${sessionPlans.length + 1}`;
        const addingVariant = MULTI_VARIANT_PLANS_ENABLED && addingVariantSessionKey === primary.sessionKey;
        return (
          <section className="plan-session-editor" key={primary.sessionKey}>
            <div className="plan-session-heading">
              <div><span>场次</span><strong>{primary.sessionName || primary.sessionKey}</strong></div>
              <div className="plan-session-actions">
                {allowAdd && MULTI_VARIANT_PLANS_ENABLED && !addingVariant && <button className="button small ghost" type="button" onClick={() => setAddingVariantSessionKey(primary.sessionKey)}>新增方案</button>}
                {allowDelete && <button className="button small danger" type="button" onClick={async () => {
                  if (!doubleConfirm(
                    `确定删除“${primary.sessionName || primary.sessionKey}”整个场次吗？`,
                    "该场次下所有方案都会删除。仅待定且没有任何入金、审批或派奖历史的空场次可以删除。",
                  )) return;
                  const deleted = await mutate("/api/plans", "DELETE", { id: primary.id, version: primary.version, scope: "SESSION" }, "场次已删除");
                  if (deleted) {
                    setAddingVariantSessionKey(null);
                    onSaved?.(primary);
                  }
                }}>删除场次</button>}
              </div>
            </div>
            <div className="plan-variant-grid">
              {sessionPlans.map((plan) => (
                <PlanEditor
                  key={plan.id}
                  label={showVariantDetails
                    ? `${title} · ${plan.sessionName || plan.sessionKey} · ${plan.variantKey || "A"}${plan.variantName || "保守"}`
                    : `${title} · ${plan.sessionName || plan.sessionKey}`}
                  description={(plan.variantKey || "A") === "A" ? description : "同一场次下独立设置比赛、赔率、备注、比分和红黑结果。"}
                  businessDate={businessDate}
                  plan={plan}
                  sessionPlan={primary}
                  variantOnly={(plan.variantKey || "A") !== "A"}
                  showVariantFields={showVariantDetails}
                  mutate={mutate}
                  submitText={showVariantDetails
                    ? `更新${plan.variantKey || "A"}方案 · ${plan.variantName || "保守"}`
                    : `更新${plan.sessionName || plan.sessionKey}方案`}
                  onDelete={allowDelete ? async () => {
                    if (!doubleConfirm(
                      showVariantDetails
                        ? `确定删除${plan.variantKey || "A"}方案“${plan.variantName || "保守"}”吗？`
                        : `确定删除“${plan.sessionName || plan.sessionKey}”方案吗？`,
                      "仅待定且没有任何入金、审批或派奖历史的空方案可以删除。",
                    )) return;
                    const deleted = await mutate("/api/plans", "DELETE", { id: plan.id, version: plan.version, scope: "PLAN" }, "方案已删除");
                    if (deleted) onSaved?.(plan);
                  } : undefined}
                  onSaved={(saved) => {
                    setAddingVariantSessionKey(null);
                    onSaved?.(saved);
                  }}
                />
              ))}
              {addingVariant && (
                <PlanEditor
                  label={`${title} · ${primary.sessionName || primary.sessionKey} · 新增${nextVariantKey}方案`}
                  description="新增方案只属于当前场次，比赛名称、赔率、备注、比分和红黑结果均独立设置。"
                  businessDate={businessDate}
                  plan={null}
                  sessionPlan={primary}
                  newVariantKey={nextVariantKey}
                  variantOnly
                  showVariantFields
                  mutate={mutate}
                  submitText={`保存${nextVariantKey}方案`}
                  onSaved={(saved) => {
                    setAddingVariantSessionKey(null);
                    onSaved?.(saved);
                  }}
                />
              )}
            </div>
          </section>
        );
      })}
      {showNewEditor ? (
        <PlanEditor
          label={sorted.length ? `${title} · 新增场次` : title}
          description={sorted.length ? "同一天可继续新增早场、晚场等独立赔率和开奖结果。" : description}
          businessDate={businessDate}
          plan={null}
          newVariantKey="A"
          showVariantFields={MULTI_VARIANT_PLANS_ENABLED}
          mutate={mutate}
          submitText={sorted.length ? "保存新增场次" : `保存${title}`}
          onSaved={(plan) => {
            setAddingSession(false);
            onSaved?.(plan);
          }}
        />
      ) : allowAdd ? (
        <div className="plan-editor-add-card">
          <button className="button ghost" type="button" onClick={() => setAddingSession(true)}>新增场次</button>
        </div>
      ) : null}
      {!sorted.length && !allowAdd && <p className="muted inset">该日期暂无方案。</p>}
    </div>
  );
}

function HistoryPlanEditor({ portal, plans, mutate }: { portal: string; plans: Plan[]; mutate: Props["mutate"] }) {
  const [selectedDate, setSelectedDate] = useState(yesterday());
  const [loadedPlans, setLoadedPlans] = useState<Plan[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const listPlans = useMemo(() => plans.filter((plan) => dateOnly(String(plan.businessDate)) === selectedDate), [plans, selectedDate]);
  const currentPlans = loadedPlans === undefined ? listPlans : loadedPlans;

  const loadDatePlans = useRef(async (date: string) => {
    setLoading(true);
    try {
      const rows = await portalFetch<Plan[]>(portal, `/api/plans?date=${date}`);
      setLoadedPlans(rows);
    } finally {
      setLoading(false);
    }
  });

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    portalFetch<Plan[]>(portal, `/api/plans?date=${selectedDate}`)
      .then((rows) => { if (!ignore) setLoadedPlans(rows); })
      .catch(() => { if (!ignore) setLoadedPlans(listPlans); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [listPlans, portal, selectedDate]);

  return (
    <details className="panel">
      <summary>历史方案查询/修改</summary>
      <div className="instruction inset">用于补录或修改以前任意日期的方案、场次、赔率、备注和红黑结果。修改后，派奖和走势图会按最新方案重新计算。</div>
      <div className="inline-form inset">
        <label>切换日期<input className="input" type="date" value={selectedDate} onChange={(event) => {
          setSelectedDate(event.target.value);
          setLoadedPlans(undefined);
        }} /></label>
      </div>
      {loading && <p className="muted inset">正在读取该日期方案...</p>}
      <PlanDateEditors
        title="历史方案"
        description={currentPlans.length ? "该日期已有方案，可直接修改对应场次。" : "该日期还没有方案，填写后会新建。"}
        businessDate={selectedDate}
        plans={currentPlans}
        mutate={mutate}
        allowDelete={false}
        onSaved={() => void loadDatePlans.current(selectedDate)}
      />
    </details>
  );
}

export function SettingsPanel(props: Props) {
  const { user, portal, plans, accounts, installPrompt, mutate } = props;
  const todayDate = today();
  const yesterdayDate = yesterday();
  const todayPlans = useMemo(() => sortPlans(plans.filter((plan) => dateOnly(String(plan.businessDate)) === todayDate)), [plans, todayDate]);
  const yesterdayPlans = useMemo(() => sortPlans(plans.filter((plan) => dateOnly(String(plan.businessDate)) === yesterdayDate)), [plans, yesterdayDate]);
  const accountManagementAllowed = canManageSalesAccounts(user.role);
  const adminCreationAllowed = canCreateAdminAccounts(user.role);
  const planEditingAllowed = canEditPlans(user.role);
  const salespersonAccounts = accounts.filter((account) => account.role === "SALESPERSON" && account.active !== false);

  async function exportPurchases() {
    const response = await fetch(`/api/export?to=${today()}`, { headers: { "x-portal": portal } });
    if (!response.ok) throw new Error((await response.json()).error ?? "导出失败");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `purchases-${today()}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="section-stack">
      <div><span className="eyebrow">系统与安全</span><h1>设置</h1></div>

      {planEditingAllowed && (
        <>
          <details className="panel">
            <summary>方案与红黑结果</summary>
            <PlanDateEditors
              title="昨日方案"
              description="昨天推荐的方案，今天填写红/黑结果；系统按对应场次计算昨日购买的派奖。"
              businessDate={yesterdayDate}
              plans={yesterdayPlans}
              mutate={mutate}
              allowAdd={false}
            />
            <PlanDateEditors
              title="今日方案"
              description="今天给客户推荐的新方案，通常先保持待定，开奖后再改为红或黑。"
              businessDate={todayDate}
              plans={todayPlans}
              mutate={mutate}
            />
          </details>
          <HistoryPlanEditor portal={portal} plans={plans} mutate={mutate} />
        </>
      )}

      {!planEditingAllowed && user.role !== "SALESPERSON" && (
        <details className="panel">
          <summary>方案权限</summary>
          <p className="muted inset">当前角色只能查看方案和统计，不能新增或修改方案、赔率、红黑结果。</p>
        </details>
      )}

      {accountManagementAllowed && (
        <details className="panel">
          <summary>账户与固定后缀</summary>
          <form className="form-grid inset" onSubmit={async (event) => {
            event.preventDefault();
            const formElement = event.currentTarget;
            const form = new FormData(formElement);
            const ok = await mutate("/api/users", "POST", {
              username: form.get("username"),
              displayName: form.get("displayName"),
              password: form.get("password"),
              role: form.get("role"),
              portalSlug: form.get("portalSlug"),
            }, "账户已创建");
            if (ok) formElement.reset();
          }}>
            <label>登录账号<input className="input" name="username" required /></label>
            <label>显示姓名<input className="input" name="displayName" required /></label>
            <label>初始密码<input className="input" type="password" name="password" minLength={6} required /></label>
            <label>角色<select className="select" name="role">
              <option value="SALESPERSON">销售</option>
              {adminCreationAllowed && <option value="ADMIN">次级管理员</option>}
              {adminCreationAllowed && <option value="SALES_ADMIN">销售管理员</option>}
              {adminCreationAllowed && <option value="READONLY_ADMIN">只读管理员</option>}
            </select></label>
            <label className="full">销售拼音后缀<input className="input" name="portalSlug" placeholder="例如 zhangsan；管理员留空" /></label>
            <button className="button primary full">创建账户</button>
          </form>
          <div className="simple-list inset">{accounts.map((account) => {
            const isSalesperson = account.role === "SALESPERSON";
            const canEditAccount = user.role === "SUPER_ADMIN" ? account.role !== "SUPER_ADMIN" : isSalesperson;
            const canDelete = canEditAccount && account.id !== user.id;
            return (
              <div className="account-row" key={account.id}>
                <div><strong>{account.displayName}</strong><span>{account.username} · {roleName(account.role)}{isSalesperson && account.portalSlug ? ` · /${account.portalSlug}` : ""}</span></div>
                {canEditAccount ? (
                  <div className="account-actions stacked">
                    <details className="mini-details">
                      <summary>编辑账户</summary>
                      <form className="form-grid inset" onSubmit={async (event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        await mutate("/api/users", "PATCH", {
                          id: account.id,
                          username: form.get("username"),
                          displayName: form.get("displayName"),
                          password: form.get("password") || undefined,
                          ...(isSalesperson ? { portalSlug: form.get("portalSlug") } : {}),
                        }, "账户信息已保存，旧会话已失效");
                      }}>
                        <label>登录账号<input className="input" name="username" defaultValue={account.username} required /></label>
                        <label>显示姓名<input className="input" name="displayName" defaultValue={account.displayName} required /></label>
                        {isSalesperson && <label>销售后缀<input className="input" name="portalSlug" defaultValue={account.portalSlug ?? ""} required /></label>}
                        {!isSalesperson && <label>固定入口<input className="input" value="/admin" readOnly /></label>}
                        <label className="full">重置密码<input className="input" type="password" name="password" minLength={6} placeholder="不改密码就留空" /></label>
                        <button className="button small primary full">保存账户</button>
                      </form>
                    </details>
                    {canDelete && isSalesperson && (
                      <details className="mini-details danger-details">
                        <summary>删除销售</summary>
                        <form className="form-grid inset" onSubmit={async (event) => {
                          event.preventDefault();
                          const form = new FormData(event.currentTarget);
                          const strategy = String(form.get("strategy"));
                          const targetSalespersonId = String(form.get("targetSalespersonId") ?? "");
                          if (strategy === "TRANSFER" && !targetSalespersonId) {
                            window.alert("请选择接收客户群的销售");
                            return;
                          }
                          if (!doubleConfirm(`确认删除销售“${account.displayName}”？历史购买业绩不会转移。`, "再次确认删除该销售账号。")) return;
                          await mutate("/api/users", "DELETE", {
                            id: account.id,
                            strategy,
                            targetSalespersonId: strategy === "TRANSFER" ? targetSalespersonId : undefined,
                            archivedReason: form.get("archivedReason"),
                          }, "销售账户已删除");
                        }}>
                          <label>处理名下客户群<select className="select" name="strategy" defaultValue="ARCHIVE">
                            <option value="ARCHIVE">销毁，设为无效客户群</option>
                            <option value="TRANSFER">转移给其他销售</option>
                          </select></label>
                          <label>转移给<select className="select" name="targetSalespersonId" defaultValue="">
                            <option value="">选择销售</option>
                            {salespersonAccounts.filter((item) => item.id !== account.id).map((item) => <option key={item.id} value={item.id}>{item.displayName} · {item.username}</option>)}
                          </select></label>
                          <label className="full">销毁原因<input className="input" name="archivedReason" defaultValue="销售账号已停用" /></label>
                          <button className="button small danger full">确认删除销售</button>
                        </form>
                      </details>
                    )}
                    {canDelete && !isSalesperson && (
                      <button className="button small danger" type="button" onClick={() => {
                        if (doubleConfirm(`确认删除账户“${account.displayName}”？删除后该账户不能登录。`, "再次确认删除该账户。")) {
                          void mutate("/api/users", "DELETE", { id: account.id }, "账户已删除");
                        }
                      }}>删除</button>
                    )}
                  </div>
                ) : (
                  <div className="account-actions">{isSalesperson ? <b>/{account.portalSlug}</b> : <b>/admin</b>}</div>
                )}
              </div>
            );
          })}{!accounts.length && <div className="empty">暂无可管理账户</div>}</div>
        </details>
      )}

      {user.role !== "SALESPERSON" && (
        <details className="panel">
          <summary>统计与导出</summary>
          <div className="inline-form inset">
            <button type="button" className="button primary" onClick={() => void exportPurchases()}>导出本月CSV</button>
          </div>
        </details>
      )}

      <details className="panel">
        <summary>安装到手机桌面</summary>
        <p className="muted">当前固定入口：<code>/{portal}</code>。后台为在线模式，断网时不能登录或保存。</p>
        {installPrompt ? (
          <button className="button primary" onClick={() => installPrompt.prompt()}>安装桌面应用</button>
        ) : (
          <div className="instruction">
            <b>iPhone</b>：使用 Safari 打开，点击分享按钮，再选择“添加到主屏幕”。<br />
            <b>安卓</b>：浏览器菜单中选择“安装应用”或“添加到主屏幕”。
          </div>
        )}
      </details>

      <button className="button danger" onClick={async () => { await fetch("/api/auth/logout", { method: "POST" }); location.reload(); }}>退出登录</button>
    </section>
  );
}
