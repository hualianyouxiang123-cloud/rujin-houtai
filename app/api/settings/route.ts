import type { NextRequest } from "next/server";
import { withAuth, ok } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  return withAuth(request, async () => {
    const setting = await prisma.systemSetting.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    return ok({
      id: setting.id,
      version: setting.version,
    });
  });
}
