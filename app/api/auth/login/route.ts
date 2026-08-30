import argon2 from "argon2";
import * as OTPAuth from "otpauth";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AUTH_COOKIE, TRUSTED_DEVICE_COOKIE, createSessionToken, createTrustedDeviceToken, isTrustedDevice, trustedDeviceCookieMaxAge, shouldUseSecureCookies } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { portalForRole } from "@/lib/portal";

const inputSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
  portal: z.string().min(1).max(32),
  totp: z.string().regex(/^\d{6}$/).optional().or(z.literal("")).nullable(),
});

const attempts = new Map<string, { count: number; resetAt: number }>();

function rateLimited(ip: string) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  entry.count += 1;
  return entry.count > 10;
}

export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) return NextResponse.json({ error: "登录尝试过多，请15分钟后再试" }, { status: 429 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "账号或密码错误" }, { status: 400 });
  const { username, password, portal, totp } = parsed.data;
  const user = await prisma.user.findUnique({ where: { username } });
  const genericError = NextResponse.json({ error: "账号、密码或登录入口不正确" }, { status: 401 });
  if (!user?.active || portalForRole(user.role, user.portalSlug) !== portal) return genericError;
  if (!(await argon2.verify(user.passwordHash, password).catch(() => false))) return genericError;

  let trustThisDevice = false;
  let totpVerified = user.role !== "SUPER_ADMIN" || !user.totpEnabled;
  if (user.role === "SUPER_ADMIN" && user.totpEnabled) {
    totpVerified = await isTrustedDevice(user, request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value);
  }
  if (user.role === "SUPER_ADMIN" && user.totpEnabled && user.totpSecret && totp) {
    const verifier = new OTPAuth.TOTP({
      issuer: "Deposit Console",
      label: user.username,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(user.totpSecret),
    });
    totpVerified = verifier.validate({ token: totp, window: 1 }) !== null;
    trustThisDevice = totpVerified;
  }
  if (user.role === "SUPER_ADMIN" && user.totpEnabled && !totpVerified) {
    return NextResponse.json({ error: "新设备登录需输入正确的动态验证码", requiresTotp: true }, { status: 401 });
  }

  const token = await createSessionToken(user, totpVerified);
  attempts.delete(ip);
  const response = NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      portalSlug: user.portalSlug,
      totpEnabled: user.totpEnabled,
      mustChangePassword: user.mustChangePassword,
    },
  });
  response.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: shouldUseSecureCookies(request),
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  if (trustThisDevice) {
    response.cookies.set(TRUSTED_DEVICE_COOKIE, await createTrustedDeviceToken(user), {
      httpOnly: true,
      sameSite: "strict",
      secure: shouldUseSecureCookies(request),
      path: "/",
      maxAge: trustedDeviceCookieMaxAge(),
    });
  }
  return response;
}
