import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { businessDate } from "@/lib/dates";
import { dailyCloseSnapshot, isProtectedDailyClose, lockDailyClose, lockDailyCloseQueue, resolveDailyCloseTarget } from "@/lib/daily-close";
import { prisma } from "@/lib/prisma";

const schema = z.object({ businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

function closeStatus(close: { status: "PENDING" | "CONFIRMED"; changedAfterConfirmation: boolean } | null, hasRecords: boolean) {
  if (!hasRecords) return "NO_DATA" as const;
  if (close?.changedAfterConfirmation) return "CHANGED_AFTER_CONFIRMATION" as const;
  if (isProtectedDailyClose(close)) return "CONFIRMED" as const;
  return "UNCONFIRMED" as const;
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("只有销售可以查看本人账目确认", 403);
    const target = await resolveDailyCloseTarget(prisma, user.id);
    const requested = new URL(request.url).searchParams.get("date");
    const selectedDate = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested)
      ? requested
      : target.activeDateKey;
    if (selectedDate > target.eligibleDateKey) return fail("该账目日期尚未开放", 400);
    const date = businessDate(selectedDate);
    const [recordCount, current, close, pendingAdjustmentCount] = await Promise.all([
      prisma.purchase.count({ where: { salespersonId: user.id, businessDate: date } }),
      dailyCloseSnapshot(prisma, user.id, date),
      prisma.dailyClose.findUnique({
        where: { businessDate_salespersonId: { businessDate: date, salespersonId: user.id } },
      }),
      prisma.purchaseAdjustmentRequest.count({
        where: { salespersonId: user.id, businessDate: date, status: "PENDING" },
      }),
    ]);
    const status = closeStatus(close, recordCount > 0);
    return ok({
      selectedDate,
      activeDate: target.activeDateKey,
      eligibleDate: target.eligibleDateKey,
      nextRolloverAt: target.nextRolloverAt,
      status,
      hasRecords: recordCount > 0,
      pendingAdjustmentCount,
      canConfirm: selectedDate === target.activeDateKey && recordCount > 0 && status === "UNCONFIRMED" && pendingAdjustmentCount === 0,
      current,
      confirmed: close ? {
        purchaseCount: close.purchaseCount,
        receivedAmountCents: close.receivedAmountCents,
        regularAmountCents: close.regularAmountCents,
        specialTicketAmountCents: close.specialTicketAmountCents,
        regularWechatAmountCents: close.regularWechatAmountCents,
        regularDistributionAmountCents: close.regularDistributionAmountCents,
        regularAlipayAmountCents: close.regularAlipayAmountCents,
        regularSessionAmounts: close.regularSessionAmounts,
        confirmedAt: close.confirmedAt,
        changedAfterConfirmation: close.changedAfterConfirmation,
      } : null,
    });
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("只有销售本人可以确认账目", 403);
    const input = schema.parse(await request.json());
    const date = businessDate(input.businessDate);
    const result = await prisma.$transaction(async (tx) => {
      await lockDailyCloseQueue(tx, user.id);
      const target = await resolveDailyCloseTarget(tx, user.id);
      if (input.businessDate !== target.activeDateKey) {
        throw new Error(`请先确认 ${target.activeDateKey} 的账目`);
      }
      await lockDailyClose(tx, user.id, date);
      const [recordCount, existing, pendingAdjustmentCount] = await Promise.all([
        tx.purchase.count({ where: { salespersonId: user.id, businessDate: date } }),
        tx.dailyClose.findUnique({
          where: { businessDate_salespersonId: { businessDate: date, salespersonId: user.id } },
        }),
        tx.purchaseAdjustmentRequest.count({
          where: { salespersonId: user.id, businessDate: date, status: "PENDING" },
        }),
      ]);
      if (!recordCount) throw new Error("该日期没有入金记录，无需确认");
      if (isProtectedDailyClose(existing)) throw new Error("该日期账目已经确认，不能重复确认");
      if (pendingAdjustmentCount) throw new Error("该日期有待审批修改，请等待管理员处理后再确认");
      const snapshot = await dailyCloseSnapshot(tx, user.id, date);
      const confirmedAt = new Date();
      const close = await tx.dailyClose.upsert({
        where: { businessDate_salespersonId: { businessDate: date, salespersonId: user.id } },
        update: {
          status: "CONFIRMED",
          ...snapshot,
          confirmedAt,
          changedAfterConfirmation: false,
          reopenedAt: null,
          version: { increment: 1 },
        },
        create: {
          businessDate: date,
          salespersonId: user.id,
          status: "CONFIRMED",
          ...snapshot,
          confirmedAt,
          changedAfterConfirmation: false,
          reopenedAt: null,
        },
      });
      return { close, before: existing };
    }, { isolationLevel: "Serializable" });
    await audit(request, user.id, "CONFIRM", "DailyClose", result.close.id, result.before, result.close);
    return ok(result.close);
  });
}
