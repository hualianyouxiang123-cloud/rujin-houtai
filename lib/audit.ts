import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { jsonSafe } from "./json";

export async function audit(
  request: NextRequest,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
) {
  await prisma.auditLog.create({
    data: {
      actorId,
      action,
      entityType,
      entityId,
      before: before ? jsonSafe(before) : undefined,
      after: after ? jsonSafe(after) : undefined,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent"),
    },
  });
}
