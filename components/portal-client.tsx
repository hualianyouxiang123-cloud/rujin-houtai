"use client";

import { useCallback, useEffect, useState } from "react";
import { DashboardApp } from "./dashboard-app";
import { portalFetch } from "@/lib/api-client";

export type PortalRole = "SUPER_ADMIN" | "ADMIN" | "SALES_ADMIN" | "READONLY_ADMIN" | "SALESPERSON";

export type PortalUser = {
  id: string;
  username: string;
  displayName: string;
  role: PortalRole;
  portalSlug: string | null;
  totpEnabled: boolean;
  mustChangePassword: boolean;
};

const LOGO_SRC = "/deposit-console.svg?v=1";
const MANIFEST_VERSION = "standalone-v1";

export function PortalClient({ portal }: { portal: string }) {
  const [user, setUser] = useState<PortalUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [totpSetup, setTotpSetup] = useState<{ secret: string; uri: string; qrDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const check = useCallback(async () => {
    setChecking(true);
    try {
      const current = (await portalFetch<PortalUser>(portal, "/api/auth/me")) as PortalUser;
      setUser(current);
    } catch {
      setUser(null);
    } finally {
      setChecking(false);
    }
  }, [portal]);

  useEffect(() => {
    document.querySelector('link[rel="manifest"]')?.remove();
    const manifest = document.createElement("link");
    manifest.rel = "manifest";
    manifest.href = `/manifest/${portal}?v=${MANIFEST_VERSION}`;
    document.head.appendChild(manifest);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    void check();
  }, [check, portal]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
          totp: form.get("totp") ?? "",
          portal,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setUser(data.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "登录失败");
    }
  }

  if (checking) return <main className="center-page"><div className="loader" /><p>正在验证专属入口…</p></main>;

  if (!user) {
    return (
      <main className="login-page">
        <section className="login-card">
          <div className="brand-row">
            <div className="brand-mark small"><img src={LOGO_SRC} alt="" /></div>
            <div>
              <strong>入金后台</strong>
              <span>{portal === "admin" ? "管理员入口" : `销售入口 · ${portal}`}</span>
            </div>
          </div>
          <h1>登录专属后台</h1>
          <p className="muted">账号只能在分配的固定入口登录。系统为在线模式，断网时不能登录或保存。</p>
          <form onSubmit={login} className="form-stack">
            <label>账号<input className="input" name="username" autoComplete="username" required /></label>
            <label>密码<input className="input" type="password" name="password" autoComplete="current-password" required /></label>
            {portal === "admin" && <label>动态验证码（总管理员新设备登录时填写）<input className="input" name="totp" inputMode="numeric" maxLength={6} /></label>}
            <button className="button primary wide" type="submit">登录</button>
          </form>
          {error && <p className="error-text">{error}</p>}
        </section>
      </main>
    );
  }

  if (user.role === "SUPER_ADMIN" && !user.totpEnabled) {
    return (
      <main className="login-page">
        <section className="login-card">
          <div className="brand-row">
            <div className="brand-mark small"><img src={LOGO_SRC} alt="" /></div>
            <div><strong>管理员安全设置</strong><span>首次登录必须启用动态验证码</span></div>
          </div>
          <h1>绑定验证器</h1>
          {!totpSetup ? (
            <>
              <p className="muted">请使用 Microsoft Authenticator、Google Authenticator 等验证器扫码绑定。</p>
              <button className="button primary wide" onClick={async () => {
                try {
                  setTotpSetup(await portalFetch<any>(portal, "/api/auth/totp/setup", { method: "POST", body: "{}" }) as any);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "设置失败");
                }
              }}>生成绑定二维码</button>
            </>
          ) : (
            <div className="form-stack">
              <p className="muted">打开验证器，直接扫描二维码绑定。</p>
              <img className="totp-qr" src={totpSetup.qrDataUrl} alt="动态验证码绑定二维码" />
              <details><summary>无法扫码时展开备用密钥</summary><code className="secret-code">{totpSetup.secret}</code></details>
              <label>验证器中的6位验证码<input className="input pin-input" inputMode="numeric" maxLength={6} value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))} /></label>
              <button className="button primary wide" disabled={totpCode.length !== 6} onClick={async () => {
                try {
                  await portalFetch(portal, "/api/auth/totp/confirm", { method: "POST", body: JSON.stringify({ code: totpCode }) });
                  setUser({ ...user, totpEnabled: true });
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "验证失败");
                }
              }}>完成绑定</button>
            </div>
          )}
          {error && <p className="error-text">{error}</p>}
        </section>
      </main>
    );
  }

  if (user.mustChangePassword) {
    return (
      <main className="login-page">
        <section className="login-card">
          <div className="brand-row"><div className="brand-mark small"><img src={LOGO_SRC} alt="" /></div><div><strong>账户安全</strong><span>首次登录必须更换临时密码</span></div></div>
          <h1>设置新密码</h1>
          <p className="muted">至少6位，可以使用6位数字；建议不要和其他平台重复。</p>
          <div className="form-stack">
            <input className="input" type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
            <button className="button primary wide" onClick={async () => {
              try {
                await portalFetch(portal, "/api/auth/change-password", { method: "POST", body: JSON.stringify({ password: newPassword }) });
                setUser({ ...user, mustChangePassword: false });
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "密码修改失败");
              }
            }}>保存新密码</button>
          </div>
          {error && <p className="error-text">{error}</p>}
        </section>
      </main>
    );
  }

  return <DashboardApp portal={portal} user={user} />;
}
