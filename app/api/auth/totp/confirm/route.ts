import * as OTPAuth from "otpauth";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AUTH_COOKIE, TRUSTED_DEVICE_COOKIE, authenticateRequest, createSessionToken, createTrustedDeviceToken, trustedDeviceCookieMaxAge, shouldUseSecureCookies } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const schema = z.object({ code: z.string().regex(/^\d{6}$/) });

export async function POST(request: NextRequest) {
  const user = await authenticateRequest(request);
  if (!user) return NextResponse.json({ error: "登录已失效" }, { status: 401 });
  if (user.role !== "SUPER_ADMIN") return NextResponse.json({ error: "无权限绑定动态验证器" }, { status: 403 });
  const input = schema.parse(await request.json());
  const full = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!full.totpSecret) return NextResponse.json({ error: "请先生成动态验证密钥" }, { status: 400 });
  const totp = new OTPAuth.TOTP({
    issuer: "Deposit Console",
    label: full.username,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(full.totpSecret),
  });
  if (totp.validate({ token: input.code, window: 1 }) === null) {
    return NextResponse.json({ error: "动态验证码错误" }, { status: 400 });
  }
  const updated = await prisma.user.update({
    where: { id: full.id },
    data: { totpEnabled: true, sessionVersion: { increment: 1 } },
  });
  const token = await createSessionToken(updated, true);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: shouldUseSecureCookies(request),
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  response.cookies.set(TRUSTED_DEVICE_COOKIE, await createTrustedDeviceToken(updated), {
    httpOnly: true,
    sameSite: "strict",
    secure: shouldUseSecureCookies(request),
    path: "/",
    maxAge: trustedDeviceCookieMaxAge(),
  });
  return response;
}
