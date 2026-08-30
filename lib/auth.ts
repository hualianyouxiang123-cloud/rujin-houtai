import type { Role, User } from "@prisma/client";
import { jwtVerify, SignJWT } from "jose";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "./prisma";
import { portalForRole } from "./portal";

export const AUTH_COOKIE = "deposit_console_session";
export const TRUSTED_DEVICE_COOKIE = "deposit_console_trusted_device";
const TRUSTED_DEVICE_MAX_AGE = 60 * 60 * 24 * 30;

export function shouldUseSecureCookies(request?: NextRequest) {
  if (process.env.COOKIE_SECURE === "false") return false;
  if (process.env.COOKIE_SECURE === "true") return true;
  if (request) {
    return request.headers.get("x-forwarded-proto") === "https" || request.nextUrl.protocol === "https:";
  }
  return process.env.NODE_ENV === "production";
}

export type SessionClaims = {
  sub: string;
  role: Role;
  portal: string;
  sessionVersion: number;
  totpVerified: boolean;
};

function secret() {
  const configured = process.env.AUTH_SECRET;
  if (configured) {
    if (process.env.NODE_ENV === "production" && configured.length < 32) {
      throw new Error("AUTH_SECRET must contain at least 32 characters in production");
    }
    return new TextEncoder().encode(configured);
  }
  if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET is required in production");
  return new TextEncoder().encode("development-only-change-this-secret");
}

export async function createSessionToken(user: User, totpVerified: boolean) {
  const portal = portalForRole(user.role, user.portalSlug);
  if (!portal) throw new Error("销售账号未配置入口");
  return new SignJWT({
    role: user.role,
    portal,
    sessionVersion: user.sessionVersion,
    totpVerified,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(secret());
}

export async function createTrustedDeviceToken(user: User) {
  const portal = portalForRole(user.role, user.portalSlug);
  if (!portal) throw new Error("账号未配置入口");
  return new SignJWT({
    purpose: "trusted-device",
    role: user.role,
    portal,
    sessionVersion: user.sessionVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(secret());
}

export async function isTrustedDevice(user: User, token?: string | null) {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload.purpose === "trusted-device" &&
      payload.sub === user.id &&
      payload.role === user.role &&
      payload.portal === portalForRole(user.role, user.portalSlug) &&
      payload.sessionVersion === user.sessionVersion;
  } catch {
    return false;
  }
}

export function trustedDeviceCookieMaxAge() {
  return TRUSTED_DEVICE_MAX_AGE;
}

export async function verifySessionToken(token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload as unknown as SessionClaims;
  } catch {
    return null;
  }
}

export type AuthUser = Pick<
  User,
  | "id"
  | "username"
  | "displayName"
  | "role"
  | "portalSlug"
  | "active"
  | "sessionVersion"
  | "totpEnabled"
  | "mustChangePassword"
>;

async function validateClaims(claims: SessionClaims | null, expectedPortal: string): Promise<AuthUser | null> {
  if (!claims || claims.portal !== expectedPortal || !claims.sub) return null;
  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    select: {
      id: true,
      username: true,
      displayName: true,
      role: true,
      portalSlug: true,
      active: true,
      sessionVersion: true,
      totpEnabled: true,
      mustChangePassword: true,
    },
  });
  if (!user?.active || user.sessionVersion !== claims.sessionVersion) return null;
  if (portalForRole(user.role, user.portalSlug) !== expectedPortal) return null;
  if (user.role === "SUPER_ADMIN" && user.totpEnabled && !claims.totpVerified) return null;
  return user;
}

export async function getPageUser(portal: string) {
  const store = await cookies();
  const token = store.get(AUTH_COOKIE)?.value;
  return validateClaims(token ? await verifySessionToken(token) : null, portal);
}

export async function authenticateRequest(request: NextRequest) {
  const portal = request.headers.get("x-portal") ?? "";
  const token = request.cookies.get(AUTH_COOKIE)?.value;
  return validateClaims(token ? await verifySessionToken(token) : null, portal);
}

export function isAdminLike(role: Role) {
  return role !== "SALESPERSON";
}

export function canManagePlans(role: Role) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function canManageSalesAccounts(role: Role) {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "SALES_ADMIN";
}

export function canManageAccounts(role: Role) {
  return canManageSalesAccounts(role);
}

export function canManageAdminAccounts(role: Role) {
  return role === "SUPER_ADMIN";
}

export function canApproveAdjustments(role: Role) {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "SALES_ADMIN";
}

export function canResetSalesManagement(role: Role) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function canTransferGroups(role: Role) {
  return role === "SUPER_ADMIN" || role === "SALES_ADMIN";
}

export function canWriteBusinessAsAdmin(role: Role) {
  void role;
  return false;
}

export function canEditGlobalSettings(role: Role) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function canEditPersonalSettings(role: Role) {
  return role === "SALESPERSON";
}

export function scopeFor(user: AuthUser) {
  return user.role === "SALESPERSON" ? { salespersonId: user.id } : {};
}
