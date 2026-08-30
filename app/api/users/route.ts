import argon2 from "argon2";
import { Prisma, type Role } from "@prisma/client";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canManageAccounts } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { validatePortalSlug } from "@/lib/portal";

const manageableRoles = ["ADMIN", "SALES_ADMIN", "READONLY_ADMIN", "SALESPERSON"] as const;

const createSchema = z.object({
  username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9_-]+$/),
  displayName: z.string().trim().min(1).max(80),
  password: z.string().min(6).max(200),
  role: z.enum(manageableRoles),
  portalSlug: z.string().trim().optional(),
});

const updateSchema = z.object({
  id: z.string().uuid(),
  username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  portalSlug: z.string().trim().optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  active: z.boolean().optional(),
  password: z.string().min(6).max(200).optional(),
});

const deleteSchema = z.object({
  id: z.string().uuid(),
  strategy: z.enum(["TRANSFER", "ARCHIVE"]).optional(),
  targetSalespersonId: z.string().uuid().optional(),
  archivedReason: z.string().trim().max(500).optional(),
});

function canManageTargetRole(actorRole: Role, targetRole: Role) {
  if (actorRole === "SUPER_ADMIN") return targetRole !== "SUPER_ADMIN";
  if (actorRole === "ADMIN" || actorRole === "SALES_ADMIN") return targetRole === "SALESPERSON";
  return false;
}

function visibleRoleFilter(role: Role) {
  if (role === "SUPER_ADMIN") return {};
  if (role === "ADMIN" || role === "SALES_ADMIN") return { role: "SALESPERSON" as const };
  return null;
}

function duplicateMessage(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return "账号名或销售入口后缀已存在，请换一个";
  }
  return null;
}

function transferredGroupName(baseName: string, index: number) {
  const suffix = index === 1 ? "-转移" : `-转移${index}`;
  return `${baseName.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManageAccounts(user.role)) return fail("无权管理账户", 403);
    const roleFilter = visibleRoleFilter(user.role);
    if (roleFilter === null) return fail("无权管理账户", 403);
    const users = await prisma.user.findMany({
      where: { active: true, ...roleFilter },
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        portalSlug: true,
        active: true,
        totpEnabled: true,
        updatedAt: true,
      },
      orderBy: [{ role: "asc" }, { displayName: "asc" }],
    });
    return ok(users);
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManageAccounts(user.role)) return fail("无权管理账户", 403);
    const input = createSchema.parse(await request.json());
    if (!canManageTargetRole(user.role, input.role as Role)) return fail("无权创建该角色", 403);
    if (input.role === "SALESPERSON") {
      const error = validatePortalSlug(input.portalSlug ?? "");
      if (error) return fail(error);
    }
    try {
      const created = await prisma.user.create({
        data: {
          username: input.username,
          displayName: input.displayName,
          passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }),
          role: input.role,
          portalSlug: input.role === "SALESPERSON" ? input.portalSlug : null,
        },
        select: { id: true, username: true, displayName: true, role: true, portalSlug: true, active: true },
      });
      await audit(request, user.id, "CREATE", "User", created.id, undefined, created);
      return ok(created, { status: 201 });
    } catch (error) {
      const message = duplicateMessage(error);
      if (message) return fail(message, 409);
      throw error;
    }
  });
}

export async function PATCH(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManageAccounts(user.role)) return fail("无权管理账户", 403);
    const input = updateSchema.parse(await request.json());
    const before = await prisma.user.findUniqueOrThrow({ where: { id: input.id } });
    if (!canManageTargetRole(user.role, before.role)) return fail("无权管理该账户", 403);
    if (input.portalSlug !== undefined) {
      if (before.role !== "SALESPERSON") return fail("管理员不使用销售后缀");
      const error = validatePortalSlug(input.portalSlug);
      if (error) return fail(error);
    }
    try {
      const updated = await prisma.user.update({
        where: { id: input.id },
        data: {
          username: input.username,
          portalSlug: input.portalSlug,
          displayName: input.displayName,
          active: input.active,
          passwordHash: input.password
            ? await argon2.hash(input.password, { type: argon2.argon2id })
            : undefined,
          mustChangePassword: input.password ? true : undefined,
          sessionVersion: { increment: 1 },
        },
        select: { id: true, username: true, displayName: true, role: true, portalSlug: true, active: true },
      });
      await audit(request, user.id, "UPDATE", "User", updated.id, before, updated);
      return ok(updated);
    } catch (error) {
      const message = duplicateMessage(error);
      if (message) return fail(message, 409);
      throw error;
    }
  });
}

export async function DELETE(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManageAccounts(user.role)) return fail("无权管理账户", 403);
    const input = deleteSchema.parse(await request.json());
    if (input.id === user.id) return fail("不能删除当前登录账户");

    const before = await prisma.user.findUniqueOrThrow({ where: { id: input.id } });
    if (before.role === "SUPER_ADMIN") return fail("不能删除总管理员");
    if (!canManageTargetRole(user.role, before.role)) return fail("无权删除该账户", 403);
    if (!before.active) return fail("账户已删除");

    const uniqueSuffix = `${Date.now()}-${before.id.slice(0, 8)}`;
    const reason = input.archivedReason || "销售账号已停用";

    const updated = await prisma.$transaction(async (tx) => {
      if (before.role === "SALESPERSON") {
        await tx.purchaseAdjustmentRequest.updateMany({
          where: { salespersonId: before.id, status: "PENDING" },
          data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
        });
        if (input.strategy === "TRANSFER") {
          if (!input.targetSalespersonId || input.targetSalespersonId === before.id) {
            throw new Error("请选择要转移到的销售");
          }
          const target = await tx.user.findUnique({ where: { id: input.targetSalespersonId } });
          if (!target || target.role !== "SALESPERSON" || !target.active) {
            throw new Error("目标销售不存在或已停用");
          }
          const groups = await tx.salesGroup.findMany({ where: { salespersonId: before.id, deletedAt: null }, select: { id: true, name: true } });
          for (const group of groups) {
            let name = group.name;
            let index = 1;
            while (await tx.salesGroup.findFirst({ where: { salespersonId: target.id, name, deletedAt: null, id: { not: group.id } }, select: { id: true } })) {
              name = transferredGroupName(group.name, index);
              index += 1;
            }
            await tx.salesGroup.update({
              where: { id: group.id },
              data: { salespersonId: target.id, name, version: { increment: 1 } },
            });
          }
          await tx.customer.updateMany({
            where: { salespersonId: before.id, deletedAt: null },
            data: { salespersonId: target.id, version: { increment: 1 } },
          });
        } else {
          await tx.salesGroup.updateMany({
            where: { salespersonId: before.id, deletedAt: null, status: { not: "ARCHIVED" } },
            data: { status: "ARCHIVED", archivedAt: new Date(), archivedReason: reason, version: { increment: 1 } },
          });
          await tx.customer.updateMany({
            where: { salespersonId: before.id, deletedAt: null, status: { not: "ARCHIVED" } },
            data: { status: "ARCHIVED", archivedAt: new Date(), archivedReason: reason, version: { increment: 1 } },
          });
        }
      }

      return tx.user.update({
        where: { id: input.id },
        data: {
          active: false,
          portalSlug: null,
          username: `${before.username}__deleted__${uniqueSuffix}`,
          sessionVersion: { increment: 1 },
        },
        select: { id: true, username: true, displayName: true, role: true, portalSlug: true, active: true },
      });
    });

    await audit(request, user.id, "DELETE", "User", updated.id, before, { ...updated, deleteStrategy: input.strategy ?? "ARCHIVE" });
    return ok(updated);
  });
}
