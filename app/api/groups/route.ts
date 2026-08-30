import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const updateSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  name: z.string().trim().min(1).max(80).optional(),
  status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
  archiveCustomers: z.boolean().optional(),
  archivedReason: z.string().trim().max(500).optional(),
});

const deleteSchema = z.object({
  id: z.string().uuid(),
});

async function assertActiveGroupNameAvailable(salespersonId: string, name: string, excludeGroupId?: string) {
  const duplicate = await prisma.salesGroup.findFirst({
    where: {
      salespersonId,
      name,
      deletedAt: null,
      status: { not: "ARCHIVED" },
      ...(excludeGroupId ? { id: { not: excludeGroupId } } : {}),
    },
    select: { id: true },
  });
  return duplicate ? fail("该客户群名称已存在，请换一个群名", 409) : null;
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const groups = await prisma.salesGroup.findMany({
      where: {
        deletedAt: null,
        ...(user.role === "SALESPERSON" ? { salespersonId: user.id } : {}),
      },
      include: {
        salesperson: { select: { id: true, displayName: true, portalSlug: true } },
        _count: { select: { customers: true } },
      },
      orderBy: [{ salesperson: { displayName: "asc" } }, { status: "asc" }, { name: "asc" }],
    });
    return ok(groups);
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("客户群由销售自行创建和管理", 403);
    const input = createSchema.parse(await request.json());
    const duplicateError = await assertActiveGroupNameAvailable(user.id, input.name);
    if (duplicateError) return duplicateError;
    const created = await prisma.salesGroup.create({ data: { name: input.name, salespersonId: user.id } });
    await audit(request, user.id, "CREATE", "SalesGroup", created.id, undefined, created);
    return ok(created, { status: 201 });
  });
}

export async function PATCH(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("客户群由销售自行修改", 403);
    const input = updateSchema.parse(await request.json());
    const before = await prisma.salesGroup.findUniqueOrThrow({ where: { id: input.id } });
    if (before.salespersonId !== user.id) return fail("无权修改该客户群", 403);
    if (before.deletedAt) return fail("客户群已彻底删除，不能修改或恢复", 409);

    const isArchiving = input.status === "ARCHIVED";
    const isRestoringFromArchive = before.status === "ARCHIVED" && (input.status === "ACTIVE" || input.status === "PAUSED");
    const archivedAt = isArchiving ? (before.archivedAt ?? new Date()) : isRestoringFromArchive ? null : undefined;
    const archivedReason = isArchiving ? (input.archivedReason || before.archivedReason || "客户群已设为无效") : isRestoringFromArchive ? null : undefined;
    const nextName = input.name ?? before.name;
    const nextStatus = input.status ?? before.status;
    if (nextStatus !== "ARCHIVED") {
      const duplicateError = await assertActiveGroupNameAvailable(before.salespersonId, nextName, before.id);
      if (duplicateError) return duplicateError;
    }

    const result = await prisma.$transaction(async (tx) => {
      const changed = await tx.salesGroup.updateMany({
        where: { id: input.id, version: input.version },
        data: {
          name: input.name,
          status: input.status,
          archivedAt,
          archivedReason,
          version: { increment: 1 },
        },
      });
      if (!changed.count) return null;

      if (isArchiving) {
        await tx.customer.updateMany({
          where: { groupId: input.id, deletedAt: null, status: { not: "ARCHIVED" } },
          data: {
            status: "ARCHIVED",
            archivedAt: new Date(),
            archivedReason: input.archivedReason || "客户群已设为无效",
            version: { increment: 1 },
          },
        });
      }

      return tx.salesGroup.findUniqueOrThrow({
        where: { id: input.id },
        include: {
          salesperson: { select: { id: true, displayName: true, portalSlug: true } },
          _count: { select: { customers: true } },
        },
      });
    });

    if (!result) {
      const current = await prisma.salesGroup.findUnique({ where: { id: input.id } });
      return fail("数据已被其他设备修改，请刷新后再处理", 409, { current });
    }
    await audit(request, user.id, isArchiving ? "ARCHIVE" : "UPDATE", "SalesGroup", result.id, before, result);
    return ok(result);
  });
}

export async function DELETE(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("客户群由销售自行删除", 403);
    const input = deleteSchema.parse(await request.json());
    const before = await prisma.salesGroup.findUniqueOrThrow({ where: { id: input.id } });
    if (before.salespersonId !== user.id) return fail("无权删除该客户群", 403);
    if (before.status !== "ARCHIVED") return fail("只有无效客户群才能彻底删除");
    if (before.deletedAt) return ok({ id: before.id, deletedAt: before.deletedAt, performanceMode: "KEEP" });

    const activeCustomerCount = await prisma.customer.count({
      where: { groupId: before.id, deletedAt: null, status: { not: "ARCHIVED" } },
    });
    if (activeCustomerCount > 0) {
      return fail("客户群内还有正常客户，请先把客户群设为无效后再彻底删除", 409, { activeCustomerCount });
    }

    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const hiddenCustomers = await tx.customer.updateMany({
        where: { groupId: before.id, deletedAt: null, status: "ARCHIVED" },
        data: {
          deletedAt: now,
          archivedAt: now,
          archivedReason: "客户群已彻底删除，历史业绩保留",
          version: { increment: 1 },
        },
      });
      const deleted = await tx.salesGroup.update({
        where: { id: before.id },
        data: {
          deletedAt: now,
          archivedAt: before.archivedAt ?? now,
          archivedReason: before.archivedReason ?? "客户群已彻底删除，历史业绩保留",
          version: { increment: 1 },
        },
      });
      return { deleted, hiddenCustomerCount: hiddenCustomers.count };
    });
    await audit(request, user.id, "HARD_DELETE", "SalesGroup", result.deleted.id, before, result.deleted);
    return ok({
      id: result.deleted.id,
      deletedAt: result.deleted.deletedAt,
      performanceMode: "KEEP",
      hiddenCustomerCount: result.hiddenCustomerCount,
    });
  });
}
