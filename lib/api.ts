import { NextResponse, type NextRequest } from "next/server";
import { authenticateRequest, type AuthUser } from "./auth";
import { jsonSafe } from "./json";

export function ok(data: unknown, init?: ResponseInit) {
  return NextResponse.json(jsonSafe(data), init);
}

export function fail(message: string, status = 400, details?: unknown) {
  return NextResponse.json({ error: message, details }, { status });
}

export async function withAuth(
  request: NextRequest,
  handler: (user: AuthUser) => Promise<NextResponse>,
) {
  const user = await authenticateRequest(request);
  if (!user) return fail("登录已失效或入口不正确", 401);
  if (
    user.role === "SUPER_ADMIN" &&
    !user.totpEnabled &&
    !request.nextUrl.pathname.startsWith("/api/auth/totp") &&
    request.nextUrl.pathname !== "/api/auth/me" &&
    request.nextUrl.pathname !== "/api/auth/change-password"
  ) {
    return fail("总管理员必须先绑定动态验证器", 428);
  }
  try {
    return await handler(user);
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : "操作失败";
    return fail(message, message.includes("冲突") ? 409 : 400);
  }
}
