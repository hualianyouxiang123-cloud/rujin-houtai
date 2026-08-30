import type { Role } from "@prisma/client";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canApproveAdjustments } from "@/lib/auth";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { contextualPlanVariantLabel, multiVariantPlanSessions, planVariantMapKey, sessionDisplayName } from "@/lib/plan-sessions";
import { purchaseRegularAmountCents } from "@/lib/purchase-amounts";
import { prisma } from "@/lib/prisma";

const handleSchema = z.object({
  purchaseId: z.string().uuid(),
});

function payoutDateFromRequest(request: NextRequest) {
  const date = request.nextUrl.searchParams.get("date");
  return businessDate(date ?? dateKey(addDays(businessDate(todayKey()), -1)));
}

function canHandleSpecialTickets(role: Role) {
  return role === "SALESPERSON" || canApproveAdjustments(role);
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const payoutDate = payoutDateFromRequest(request);
    const purchases = await prisma.purchase.findMany({
      where: {
        businessDate: payoutDate,
        status: "ACTIVE",
        specialTicketAmountCents: { gt: 0n },
        ...(user.role === "SALESPERSON" ? { salespersonId: user.id } : {}),
      },
      select: {
        id: true,
        businessDate: true,
        sessionKey: true,
        variantKey: true,
        amountCents: true,
        specialTicketAmountCents: true,
        customer: { select: { id: true, name: true, remarkName: true } },
        group: { select: { id: true, name: true } },
        salesperson: { select: { id: true, displayName: true } },
        specialTicketPayoutResolution: {
          select: {
            handledAmountCents: true,
            handledAt: true,
            handledByName: true,
          },
        },
      },
      orderBy: [
        { salesperson: { displayName: "asc" } },
        { group: { name: "asc" } },
        { customer: { name: "asc" } },
      ],
    });
    const plans = await prisma.dailyPlan.findMany({
      where: { businessDate: payoutDate },
      select: { businessDate: true, sessionKey: true, sessionName: true, variantKey: true, variantName: true, sortOrder: true },
    });
    const multiVariantSessions = multiVariantPlanSessions([...plans, ...purchases]);
    const planMap = new Map(plans.map((plan) => [planVariantMapKey(plan.businessDate, plan.sessionKey, plan.variantKey), plan]));

    return ok({
      businessDate: dateKey(payoutDate),
      rows: purchases.map((purchase) => {
        const resolution = purchase.specialTicketPayoutResolution;
        const handled = Boolean(resolution && resolution.handledAmountCents === purchase.specialTicketAmountCents);
        return {
          id: purchase.id,
          businessDate: dateKey(purchase.businessDate),
          sessionKey: purchase.sessionKey,
          variantKey: purchase.variantKey,
          sessionName: sessionDisplayName(planMap.get(planVariantMapKey(purchase.businessDate, purchase.sessionKey, purchase.variantKey)) ?? { sessionKey: purchase.sessionKey }),
          variantName: contextualPlanVariantLabel(planMap.get(planVariantMapKey(purchase.businessDate, purchase.sessionKey, purchase.variantKey)) ?? purchase, multiVariantSessions),
          amountCents: purchase.amountCents,
          specialTicketAmountCents: purchase.specialTicketAmountCents,
          regularAmountCents: purchaseRegularAmountCents(purchase),
          customer: purchase.customer,
          group: purchase.group,
          salesperson: purchase.salesperson,
          handled,
          handledAt: handled ? resolution?.handledAt : null,
          handledByName: handled ? resolution?.handledByName : null,
        };
      }),
    });
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canHandleSpecialTickets(user.role)) return fail("无权处理特殊票单", 403);
    const input = handleSchema.parse(await request.json());
    const purchase = await prisma.purchase.findUniqueOrThrow({
      where: { id: input.purchaseId },
      select: {
        id: true,
        salespersonId: true,
        status: true,
        specialTicketAmountCents: true,
      },
    });
    if (user.role === "SALESPERSON" && purchase.salespersonId !== user.id) return fail("无权处理该特殊票单", 403);
    if (purchase.status !== "ACTIVE" || purchase.specialTicketAmountCents <= 0n) return fail("该记录没有待处理特殊票单");

    const handled = await prisma.specialTicketPayoutResolution.upsert({
      where: { purchaseId: purchase.id },
      update: {
        handledAmountCents: purchase.specialTicketAmountCents,
        handledById: user.id,
        handledByName: user.displayName,
        handledAt: new Date(),
      },
      create: {
        purchaseId: purchase.id,
        handledAmountCents: purchase.specialTicketAmountCents,
        handledById: user.id,
        handledByName: user.displayName,
      },
    });
    await audit(request, user.id, "HANDLE", "SpecialTicketPayoutResolution", handled.id, undefined, handled);
    return ok(handled);
  });
}
