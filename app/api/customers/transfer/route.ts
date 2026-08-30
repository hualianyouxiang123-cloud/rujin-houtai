import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canTransferGroups } from "@/lib/auth";
import { businessDate, dateKey } from "@/lib/dates";
import { markDailyCloseChanged } from "@/lib/daily-close";
import { prisma } from "@/lib/prisma";

const transferSchema = z.object({
  customerId: z.string().uuid(),
  targetGroupId: z.string().uuid(),
  performanceMode: z.enum(["KEEP", "TRANSFER"]).default("KEEP"),
});

async function markDailyClosesChanged(salespersonIds: string[], dates: Date[]) {
  const uniqueSalespersonIds = [...new Set(salespersonIds)];
  const uniqueDateKeys = [...new Set(dates.map((date) => dateKey(date)))];
  for (const salespersonId of uniqueSalespersonIds) {
    for (const key of uniqueDateKeys) {
      await prisma.$transaction((tx) => markDailyCloseChanged(tx, salespersonId, businessDate(key)));
    }
  }
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canTransferGroups(user.role)) return fail("无权转移客户", 403);
    const input = transferSchema.parse(await request.json());

    const before = await prisma.customer.findUniqueOrThrow({
      where: { id: input.customerId },
      include: {
        group: { select: { id: true, name: true, status: true, salespersonId: true } },
        salesperson: { select: { id: true, displayName: true } },
      },
    });
    if (before.deletedAt) return fail("已彻底删除的客户不能转移");

    const targetGroup = await prisma.salesGroup.findUnique({
      where: { id: input.targetGroupId },
      include: {
        salesperson: { select: { id: true, displayName: true, role: true, active: true, portalSlug: true } },
      },
    });
    if (!targetGroup || targetGroup.status !== "ACTIVE") return fail("目标客户群不存在或不是有效群");
    if (targetGroup.deletedAt) return fail("目标客户群不存在或不是有效群", 409);
    const target = targetGroup.salesperson;
    if (target.role !== "SALESPERSON" || !target.active) return fail("目标销售不存在或已停用");
    if (before.salespersonId === target.id) return fail("不能转移给当前所属销售");

    const activePurchases = await prisma.purchase.findMany({
      where: { customerId: before.id, status: "ACTIVE" },
      select: { id: true, businessDate: true, amountCents: true },
      orderBy: { businessDate: "asc" },
    });
    const activeAmountCents = activePurchases.reduce((sum, purchase) => sum + purchase.amountCents, 0n);

    const result = await prisma.$transaction(async (tx) => {
      const movedCustomer = await tx.customer.update({
        where: { id: before.id },
        data: {
          salespersonId: target.id,
          groupId: targetGroup.id,
          version: { increment: 1 },
        },
        include: {
          group: { select: { id: true, name: true, status: true } },
          salesperson: { select: { id: true, displayName: true, portalSlug: true } },
        },
      });

      const movedPurchases = input.performanceMode === "TRANSFER"
        ? await tx.purchase.updateMany({
            where: { customerId: before.id },
            data: {
              salespersonId: target.id,
              groupId: targetGroup.id,
              version: { increment: 1 },
            },
          })
        : { count: 0 };

      const rejectedAdjustmentRequests = await tx.purchaseAdjustmentRequest.updateMany({
        where: { customerId: before.id, salespersonId: before.salespersonId, status: "PENDING" },
        data: { status: "REJECTED", reviewerId: user.id, reviewedAt: new Date(), version: { increment: 1 } },
      });

      return {
        movedCustomer,
        targetGroup: { id: targetGroup.id, name: targetGroup.name },
        movedPurchaseCount: movedPurchases.count,
        rejectedAdjustmentCount: rejectedAdjustmentRequests.count,
      };
    });

    if (input.performanceMode === "TRANSFER" && activePurchases.length) {
      await markDailyClosesChanged([before.salespersonId, target.id], activePurchases.map((purchase) => purchase.businessDate));
    }

    const payload = {
      customer: result.movedCustomer,
      sourceSalesperson: before.salesperson,
      targetSalesperson: target,
      sourceGroup: before.group,
      targetGroup: result.targetGroup,
      performanceMode: input.performanceMode,
      activePurchaseCount: activePurchases.length,
      activeAmountCents,
      movedPurchaseCount: result.movedPurchaseCount,
      rejectedAdjustmentCount: result.rejectedAdjustmentCount,
    };
    await audit(request, user.id, "TRANSFER", "Customer", before.id, before, payload);
    return ok(payload);
  });
}
