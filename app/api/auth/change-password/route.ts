import argon2 from "argon2";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AUTH_COOKIE, authenticateRequest, createSessionToken, shouldUseSecureCookies } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const schema = z.object({
  password: z.string().min(6, "新密码至少6位").max(200),
});

export async function POST(request: NextRequest) {
  const user = await authenticateRequest(request);
  if (!user) return NextResponse.json({ error: "登录已失效" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "密码不符合要求" }, { status: 400 });
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await argon2.hash(parsed.data.password, { type: argon2.argon2id }),
      mustChangePassword: false,
      sessionVersion: { increment: 1 },
    },
  });
  const token = await createSessionToken(updated, true);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(AUTH_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: shouldUseSecureCookies(request), path: "/", maxAge: 60 * 60 * 12 });
  return response;
}
