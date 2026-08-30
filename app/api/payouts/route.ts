import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canWriteBusinessAsAdmin } from "@/lib/auth";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { calculatePayoutCents } from "@/lib/money";
import { payoutRows } from "@/lib/payouts";
import { prisma } from "@/lib/prisma";
import { purchaseRegularAmountCents } from "@/lib/purchase-amounts";

const confirmSchema = z.object({
  items: z.array(z.object({ purchaseId: z.string().uuid(), clientId: z.string().min(8).max(100) })).min(1).max(500),
});

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const currentDate = businessDate(todayKey());
    const payoutDates = [dateKey(currentDate), dateKey(addDays(currentDate, -1))];
    const userId = user.role === "SALESPERSON" ? user.id : undefined;
    const portal = request.headers.get("x-portal") ?? "";
    const [datedRows, overdueRows] = await Promise.all([
      Promise.all(payoutDates.map((payoutDate) => payoutRows(userId, portal, {
        businessDate: payoutDate,
        includePaid: true,
      }))),
      payoutRows(userId, portal, { actionableOnly: true }),
    ]);
    const rowsById = new Map([...overdueRows, ...datedRows.flat()].map((row) => [row.id, row]));
    const rows = [...rowsById.values()].sort((a, b) => (
      dateKey(b.businessDate).localeCompare(dateKey(a.businessDate))
      || (a.plan?.sortOrder ?? 0) - (b.plan?.sortOrder ?? 0)
      || (a.plan?.sessionName ?? a.sessionKey ?? "").localeCompare(b.plan?.sessionName ?? b.sessionKey ?? "", "zh-CN")
      || a.group.name.localeCompare(b.group.name, "zh-CN")
      || (a.customer.remarkName || a.customer.name).localeCompare(b.customer.remarkName || b.customer.name, "zh-CN")
    ));
    return ok(rows);
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON" && !canWriteBusinessAsAdmin(user.role)) return fail("该角色不能确认派奖", 403);
    const input = confirmSchema.parse(await request.json());
    const allRows = await payoutRows(user.role === "SALESPERSON" ? user.id : undefined, request.headers.get("x-portal") ?? "");
    const rowMap = new Map(allRows.map((row) => [row.id, row]));
    for (const item of input.items) {
      if (!rowMap.has(item.purchaseId)) return fail("包含无权处理的购买记录", 403);
    }

    const created = await prisma.$transaction(async (tx) => {
      const confirmations = [];
      const orderedItems = [...input.items].sort((a, b) => a.purchaseId.localeCompare(b.purchaseId));
      for (const item of orderedItems) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${item.purchaseId}`}))`;
        const existing = await tx.payoutConfirmation.findUnique({ where: { clientId: item.clientId } });
        if (existing) {
          if (existing.purchaseId !== item.purchaseId) throw new Error("派奖请求号与购买记录不匹配");
          confirmations.push(existing);
          continue;
        }

        const purchase = await tx.purchase.findUnique({
          where: { id: item.purchaseId },
          select: {
            id: true,
            status: true,
            businessDate: true,
            sessionKey: true,
            variantKey: true,
            amountCents: true,
            specialTicketAmountCents: true,
          },
        });
        if (!purchase || purchase.status !== "ACTIVE") continue;
        const plan = await tx.dailyPlan.findUnique({
          where: {
            businessDate_sessionKey_variantKey: {
              businessDate: purchase.businessDate,
              sessionKey: purchase.sessionKey,
              variantKey: purchase.variantKey,
            },
          },
          select: { id: true, result: true, odds: true },
        });
        if (!plan || plan.result !== "HIT" || plan.odds === null) continue;

        const paid = await tx.payoutConfirmation.aggregate({
          where: { purchaseId: purchase.id },
          _sum: { amountCents: true },
        });
        const expected = calculatePayoutCents(purchaseRegularAmountCents(purchase), plan.odds.toString());
        const difference = expected - (paid._sum.amountCents ?? 0n);
        if (difference <= 0n) continue;

        confirmations.push(await tx.payoutConfirmation.create({
          data: {
            clientId: item.clientId,
            planId: plan.id,
            purchaseId: purchase.id,
            amountCents: difference,
            confirmedById: user.id,
          },
        }));
      }
      return confirmations;
    });

    for (const confirmation of created) {
      await audit(request, user.id, "CONFIRM", "PayoutConfirmation", confirmation.id, undefined, confirmation);
    }
    return ok(created, { status: 201 });
  });
}
