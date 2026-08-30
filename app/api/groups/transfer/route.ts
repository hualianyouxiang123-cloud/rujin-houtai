import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canTransferGroups } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const transferSchema = z.object({
  groupId: z.string().uuid(),
  targetSalespersonId: z.string().uuid(),
});

function transferredGroupName(baseName: string, index: number) {
  const suffix = index === 1 ? "-转移" : `-转移${index}`;
  return `${baseName.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canTransferGroups(user.role)) return fail("无权转移客户群", 403);
    const input = transferSchema.parse(await request.json());

    const before = await prisma.salesGroup.findUniqueOrThrow({
      where: { id: input.groupId },
      include: {
        salesperson: { select: { id: true, displayName: true } },
        _count: { select: { customers: true } },
      },
    });
    if (before.salespersonId === input.targetSalespersonId) return fail("不能转移给当前所属销售");

    if (before.deletedAt) return fail("客户群已彻底删除，不能转移", 409);

    const target = await prisma.user.findUnique({
      where: { id: input.targetSalespersonId },
      select: { id: true, displayName: true, role: true, active: true },
    });
    if (!target || target.role !== "SALESPERSON" || !target.active) return fail("目标销售不存在或已停用");

    const result = await prisma.$transaction(async (tx) => {
      let finalName = before.name;
      let index = 1;
      while (await tx.salesGroup.findFirst({
        where: {
          salespersonId: target.id,
          name: finalName,
          deletedAt: null,
          status: { not: "ARCHIVED" },
          id: { not: before.id },
        },
        select: { id: true },
      })) {
        finalName = transferredGroupName(before.name, index);
        index += 1;
      }

      const group = await tx.salesGroup.update({
        where: { id: before.id },
        data: {
          salespersonId: target.id,
          name: finalName,
          version: { increment: 1 },
        },
        include: {
          salesperson: { select: { id: true, displayName: true, portalSlug: true } },
          _count: { select: { customers: true } },
        },
      });

      const customers = await tx.customer.updateMany({
        where: { groupId: before.id },
        data: {
          salespersonId: target.id,
          version: { increment: 1 },
        },
      });

      const rejectedAdjustmentRequests = await tx.purchaseAdjustmentRequest.updateMany({
        where: { groupId: before.id, salespersonId: before.salespersonId, status: "PENDING" },
        data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
      });

      return { group, customerCount: customers.count, finalName, rejectedAdjustmentCount: rejectedAdjustmentRequests.count };
    });

    const payload = {
      group: result.group,
      sourceSalesperson: before.salesperson,
      targetSalesperson: target,
      customerCount: result.customerCount,
      finalGroupName: result.finalName,
      rejectedAdjustmentCount: result.rejectedAdjustmentCount,
    };
    await audit(request, user.id, "TRANSFER", "SalesGroup", before.id, before, payload);
    return ok(payload);
  });
}
