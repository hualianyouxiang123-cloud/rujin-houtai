import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canWriteBusinessAsAdmin } from "@/lib/auth";
import { businessDate, dateKey, todayKey } from "@/lib/dates";
import {
  assertDailyCloseUnconfirmedAfterLock,
  dailyCloseWindow,
  isProtectedDailyClose,
  lockDailyCloses,
  markDailyCloseChangedAfterLock,
} from "@/lib/daily-close";
import { jsonSafe } from "@/lib/json";
import { yuanToCents } from "@/lib/money";
import {
  emptyRegularPaymentMethodTotals,
  regularPaymentAmountsTotal,
  regularPaymentMethods,
  type RegularPaymentAmounts,
} from "@/lib/payment-methods";
import {
  DEFAULT_SESSION_KEY,
  DEFAULT_VARIANT_KEY,
  contextualPlanVariantLabel,
  multiVariantPlanSessions,
  normalizeSessionKey,
  normalizeVariantKey,
  planVariantMapKey,
  sessionDisplayName,
} from "@/lib/plan-sessions";
import { prisma } from "@/lib/prisma";
import { purchaseOwnerData } from "@/lib/purchase-ownership";
import { nextPurchaseAmounts, nextRegularPaymentAmounts, singleRegularPaymentAmounts } from "@/lib/purchase-amounts";
import { nextPurchaseVoidState, purchaseVoidScopes } from "@/lib/purchase-void";

const paymentAmountSchema = z.union([z.string(), z.number()]);
const regularPaymentAmountsSchema = z.object({
  WECHAT_TRANSFER: paymentAmountSchema.optional(),
  DISTRIBUTION_CODE: paymentAmountSchema.optional(),
  ALIPAY: paymentAmountSchema.optional(),
}).optional();

const createSchema = z.object({
  clientId: z.string().min(8).max(100),
  customerId: z.string().uuid(),
  businessDate: z.string(),
  sessionKey: z.string().trim().max(40).optional(),
  variantKey: z.string().trim().max(20).optional(),
  amount: z.union([z.string(), z.number()]),
  isSpecialTicket: z.boolean().default(false),
  regularPaymentMethod: z.enum(regularPaymentMethods).nullable().optional(),
  regularPaymentAmounts: regularPaymentAmountsSchema,
  note: z.string().trim().max(500).optional(),
});

const updateSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  amount: z.union([z.string(), z.number()]).optional(),
  isSpecialTicket: z.boolean().optional(),
  regularPaymentMethod: z.enum(regularPaymentMethods).nullable().optional(),
  regularPaymentAmounts: regularPaymentAmountsSchema,
  note: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["ACTIVE", "VOIDED"]).optional(),
  voidScope: z.enum(purchaseVoidScopes).optional(),
});

const purchaseResponseInclude = {
  customer: { select: { id: true, name: true, remarkName: true } },
  group: { select: { id: true, name: true } },
  salesperson: { select: { id: true, displayName: true } },
  payouts: true,
} as const;

function incomingRegularPaymentAmounts(
  input: {
    isSpecialTicket?: boolean;
    regularPaymentMethod?: (typeof regularPaymentMethods)[number] | null;
    regularPaymentAmounts?: Partial<Record<(typeof regularPaymentMethods)[number], string | number>>;
  },
  amountCents: bigint,
): RegularPaymentAmounts | null {
  if (input.isSpecialTicket) return null;
  if (!input.regularPaymentAmounts) {
    if (!input.regularPaymentMethod) throw new Error("尚未选择客户支付方式");
    return singleRegularPaymentAmounts(input.regularPaymentMethod, amountCents);
  }

  const amounts = emptyRegularPaymentMethodTotals(0n);
  for (const method of regularPaymentMethods) {
    const value = input.regularPaymentAmounts[method];
    if (value === undefined || value === "") continue;
    const cents = yuanToCents(value);
    if (cents <= 0n) throw new Error("已选择支付方式的金额必须大于0");
    amounts[method] = cents;
  }
  if (regularPaymentAmountsTotal(amounts) === 0n) throw new Error("尚未选择客户支付方式");
  if (regularPaymentAmountsTotal(amounts) !== amountCents) throw new Error("支付方式金额合计必须等于实付金额");
  return amounts;
}

async function resolvePlanVariant(date: Date, inputSessionKey?: string | null, inputVariantKey?: string | null, isSpecialTicket = false) {
  const plans = await prisma.dailyPlan.findMany({
    where: { businessDate: date },
    select: { sessionKey: true, sessionName: true, variantKey: true, variantName: true },
    orderBy: [{ sortOrder: "asc" }, { variantKey: "asc" }, { createdAt: "asc" }],
  });
  const normalizedSession = inputSessionKey ? normalizeSessionKey(inputSessionKey) : "";
  const normalizedVariant = inputVariantKey ? normalizeVariantKey(inputVariantKey) : "";
  if (!plans.length) {
    return {
      sessionKey: normalizedSession || DEFAULT_SESSION_KEY,
      variantKey: normalizedVariant || DEFAULT_VARIANT_KEY,
    };
  }
  const sessionKeys = [...new Set(plans.map((plan) => plan.sessionKey))];
  const sessionKey = normalizedSession
    ? plans.find((plan) => normalizeSessionKey(plan.sessionKey) === normalizedSession)?.sessionKey
    : sessionKeys.length === 1 ? sessionKeys[0] : undefined;
  if (!sessionKey) throw new Error(normalizedSession ? "所选场次不存在，请刷新后重新选择" : "请选择场次");

  const variants = plans.filter((plan) => plan.sessionKey === sessionKey);
  if (isSpecialTicket) {
    const primary = variants.find((plan) => normalizeVariantKey(plan.variantKey) === DEFAULT_VARIANT_KEY) ?? variants[0];
    return { sessionKey, variantKey: primary?.variantKey ?? DEFAULT_VARIANT_KEY };
  }
  const variantKey = normalizedVariant
    ? variants.find((plan) => normalizeVariantKey(plan.variantKey) === normalizedVariant)?.variantKey
    : variants.length === 1 ? variants[0].variantKey : undefined;
  if (!variantKey) throw new Error(normalizedVariant ? "所选方案不存在，请刷新后重新选择" : "请选择方案");
  return { sessionKey, variantKey };
}

async function requiresApproval(salespersonId: string, date: Date) {
  const close = await prisma.dailyClose.findUnique({
    where: { businessDate_salespersonId: { businessDate: date, salespersonId } },
    select: { status: true, changedAfterConfirmation: true },
  });
  return isProtectedDailyClose(close);
}

function adjustmentResponse(request: unknown, supersededCount = 0) {
  return ok({ approvalPending: true, request, supersededCount }, { status: 202 });
}

type AdjustmentTarget = {
  purchaseId?: string | null;
  customerId: string;
  businessDate: Date;
  sessionKey: string;
  variantKey: string;
};

async function supersedePendingAdjustments(tx: Prisma.TransactionClient, target: AdjustmentTarget) {
  return tx.purchaseAdjustmentRequest.updateMany({
    where: {
      status: "PENDING",
      OR: [
        ...(target.purchaseId ? [{ purchaseId: target.purchaseId }] : []),
        {
          customerId: target.customerId,
          businessDate: target.businessDate,
          sessionKey: target.sessionKey,
          variantKey: target.variantKey,
        },
      ],
    },
    data: {
      status: "REJECTED",
      reviewedAt: new Date(),
      version: { increment: 1 },
    },
  });
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const url = new URL(request.url);
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const purchases = await prisma.purchase.findMany({
      where: {
        ...(user.role === "SALESPERSON" ? { salespersonId: user.id } : {}),
        ...(url.searchParams.get("includeVoided") === "1" ? {} : { status: "ACTIVE" as const }),
        ...(from || to
          ? { businessDate: { ...(from ? { gte: businessDate(from) } : {}), ...(to ? { lte: businessDate(to) } : {}) } }
          : {}),
      },
      include: {
        customer: { select: { id: true, name: true, remarkName: true } },
        group: { select: { id: true, name: true } },
        salesperson: { select: { id: true, displayName: true } },
        payouts: true,
      },
      orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }],
      take: 2000,
    });
    const planDates = [...new Set(purchases.map((purchase) => dateKey(purchase.businessDate)))];
    const plans = planDates.length
      ? await prisma.dailyPlan.findMany({
        where: { businessDate: { in: planDates.map((key) => businessDate(key)) } },
        select: { businessDate: true, sessionKey: true, sessionName: true, variantKey: true, variantName: true },
      })
      : [];
    const multiVariantSessions = multiVariantPlanSessions([...plans, ...purchases]);
    const planMap = new Map(plans.map((plan) => [planVariantMapKey(plan.businessDate, plan.sessionKey, plan.variantKey), plan]));
    return ok(purchases.map((purchase) => {
      const plan = planMap.get(planVariantMapKey(purchase.businessDate, purchase.sessionKey, purchase.variantKey));
      return {
        ...purchase,
        sessionName: sessionDisplayName(plan ?? { sessionKey: purchase.sessionKey }),
        variantName: contextualPlanVariantLabel(plan ?? purchase, multiVariantSessions),
      };
    }));
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON" && !canWriteBusinessAsAdmin(user.role)) return fail("该角色不能录入购买记录", 403);
    const input = createSchema.parse(await request.json());
    const existing = await prisma.purchase.findUnique({ where: { clientId: input.clientId }, include: purchaseResponseInclude });
    if (existing) {
      if (user.role === "SALESPERSON" && existing.salespersonId !== user.id) return fail("无权访问该记录", 403);
      return ok(existing);
    }
    if (input.businessDate > todayKey()) return fail("不能录入未来日期");
    if (user.role === "SALESPERSON" && input.businessDate > dailyCloseWindow().eligibleDateKey) {
      return fail("该账目日期尚未开放，请在上午11点后录入");
    }
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: input.customerId }, include: { group: true } });
    if (user.role === "SALESPERSON" && customer.salespersonId !== user.id) return fail("无权为该客户录入", 403);
    if (customer.status !== "ACTIVE") return fail("暂停或归档客户不能录入购买");
    if (customer.group.status !== "ACTIVE") return fail("无效客户群不能录入购买");
    if (customer.deletedAt) return fail("客户已彻底删除，不能录入购买记录", 409);
    if (customer.group.deletedAt) return fail("客户群已彻底删除，不能录入购买记录", 409);
    const date = businessDate(input.businessDate);
    let sessionKey: string;
    let variantKey: string;
    try {
      ({ sessionKey, variantKey } = await resolvePlanVariant(date, input.sessionKey, input.variantKey, input.isSpecialTicket));
    } catch (error) {
      return fail(error instanceof Error ? error.message : "场次无效", 400);
    }
    const sameSessionPurchase = await prisma.purchase.findUnique({
      where: { customerId_businessDate_sessionKey_variantKey: { customerId: customer.id, businessDate: date, sessionKey, variantKey } },
      include: purchaseResponseInclude,
    });
    const incomingAmountCents = yuanToCents(input.amount);
    let incomingPaymentAmounts: RegularPaymentAmounts | null;
    try {
      incomingPaymentAmounts = incomingRegularPaymentAmounts(input, incomingAmountCents);
    } catch (error) {
      return fail(error instanceof Error ? error.message : "支付方式金额无效");
    }
    const amountBase = sameSessionPurchase?.status === "ACTIVE" ? sameSessionPurchase : null;
    const nextAmounts = nextPurchaseAmounts(amountBase, incomingAmountCents, input.isSpecialTicket);
    const nextPaymentAmounts = nextRegularPaymentAmounts(amountBase, incomingPaymentAmounts, input.isSpecialTicket);
    if (user.role === "SALESPERSON" && await requiresApproval(customer.salespersonId, date)) {
      const existingRequest = await prisma.purchaseAdjustmentRequest.findUnique({ where: { clientId: input.clientId } });
      if (existingRequest) return adjustmentResponse(existingRequest);
      const pending = await prisma.$transaction(async (tx) => {
        const superseded = await supersedePendingAdjustments(tx, {
          purchaseId: sameSessionPurchase?.id,
          customerId: customer.id,
          businessDate: date,
          sessionKey,
          variantKey,
        });
        const requested = await tx.purchaseAdjustmentRequest.create({
          data: {
            clientId: input.clientId,
            purchaseId: sameSessionPurchase?.id,
            salespersonId: customer.salespersonId,
            customerId: customer.id,
            groupId: customer.groupId,
            businessDate: date,
            sessionKey,
            variantKey,
            action: sameSessionPurchase ? "UPDATE" : "CREATE",
            amountCents: nextAmounts.amountCents,
            specialTicketAmountCents: nextAmounts.specialTicketAmountCents,
            ...nextPaymentAmounts,
            note: input.note,
            before: sameSessionPurchase ? jsonSafe(sameSessionPurchase) as any : undefined,
            after: jsonSafe({
              customerId: customer.id,
              salespersonId: customer.salespersonId,
              groupId: customer.groupId,
              businessDate: date,
              sessionKey,
              variantKey,
              amountCents: nextAmounts.amountCents,
              specialTicketAmountCents: nextAmounts.specialTicketAmountCents,
              ...nextPaymentAmounts,
              isSpecialTicket: input.isSpecialTicket,
              note: input.note,
              status: "ACTIVE",
            }) as any,
          },
          include: { customer: { select: { name: true } }, group: { select: { name: true } }, salesperson: { select: { displayName: true } } },
        });
        return { requested, supersededCount: superseded.count };
      });
      const { requested, supersededCount } = pending;
      await audit(request, user.id, "REQUEST", "PurchaseAdjustmentRequest", requested.id, sameSessionPurchase, requested);
      if (supersededCount) {
        await audit(request, user.id, "SUPERSEDE", "PurchaseAdjustmentRequest", requested.id, { supersededCount }, { latestRequestId: requested.id });
      }
      return adjustmentResponse(requested, supersededCount);
    }
    if (sameSessionPurchase) {
      const updated = await prisma.$transaction(async (tx) => {
        const affectedSalespersonIds = [...new Set([sameSessionPurchase.salespersonId, customer.salespersonId])];
        await lockDailyCloses(tx, affectedSalespersonIds.map((salespersonId) => ({ salespersonId, businessDate: date })));
        if (user.role === "SALESPERSON") {
          await assertDailyCloseUnconfirmedAfterLock(tx, customer.salespersonId, date);
        }
        const purchase = await tx.purchase.update({
          where: { id: sameSessionPurchase.id },
          data: {
            amountCents: nextAmounts.amountCents,
            specialTicketAmountCents: nextAmounts.specialTicketAmountCents,
            ...nextPaymentAmounts,
            note: input.note,
            status: "ACTIVE",
            ...purchaseOwnerData(customer),
            version: { increment: 1 },
          },
          include: purchaseResponseInclude,
        });
        await supersedePendingAdjustments(tx, {
          purchaseId: sameSessionPurchase.id,
          customerId: customer.id,
          businessDate: date,
          sessionKey,
          variantKey,
        });
        if (user.role !== "SALESPERSON") {
          for (const salespersonId of affectedSalespersonIds) {
            await markDailyCloseChangedAfterLock(tx, salespersonId, date);
          }
        }
        return purchase;
      });
      await audit(request, user.id, "UPDATE", "Purchase", updated.id, sameSessionPurchase, updated);
      return ok(updated);
    }
    const created = await prisma.$transaction(async (tx) => {
      await lockDailyCloses(tx, [{ salespersonId: customer.salespersonId, businessDate: date }]);
      if (user.role === "SALESPERSON") {
        await assertDailyCloseUnconfirmedAfterLock(tx, customer.salespersonId, date);
      }
      const purchase = await tx.purchase.create({
        data: {
          clientId: input.clientId,
          customerId: customer.id,
          salespersonId: customer.salespersonId,
          groupId: customer.groupId,
          businessDate: date,
          sessionKey,
          variantKey,
          amountCents: nextAmounts.amountCents,
          specialTicketAmountCents: nextAmounts.specialTicketAmountCents,
          ...nextPaymentAmounts,
          note: input.note,
        },
        include: purchaseResponseInclude,
      });
      await supersedePendingAdjustments(tx, {
        purchaseId: purchase.id,
        customerId: customer.id,
        businessDate: date,
        sessionKey,
        variantKey,
      });
      if (user.role !== "SALESPERSON") {
        await markDailyCloseChangedAfterLock(tx, customer.salespersonId, date);
      }
      return purchase;
    });
    await audit(request, user.id, "CREATE", "Purchase", created.id, undefined, created);
    return ok(created, { status: 201 });
  });
}

export async function PATCH(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON" && !canWriteBusinessAsAdmin(user.role)) return fail("该角色不能修改购买记录", 403);
    const input = updateSchema.parse(await request.json());
    const before = await prisma.purchase.findUniqueOrThrow({
      where: { id: input.id },
      include: { customer: { select: { salespersonId: true, groupId: true } } },
    });
    if (user.role === "SALESPERSON" && before.customer.salespersonId !== user.id) return fail("该客户已转移，原销售不能再修改其入金记录", 403);
    if (user.role === "SALESPERSON" && dateKey(before.businessDate) > dailyCloseWindow().eligibleDateKey) {
      return fail("该账目日期尚未开放，请在上午11点后修改");
    }
    if (input.voidScope && input.status !== "VOIDED") return fail("作废范围只能用于作废操作");
    if (input.status === "VOIDED" && input.amount !== undefined) return fail("作废和修改金额不能同时提交");

    let nextAmounts = { amountCents: before.amountCents, specialTicketAmountCents: before.specialTicketAmountCents };
    let nextPaymentAmounts = nextRegularPaymentAmounts(before, null, true);
    let nextStatus = input.status ?? before.status;
    let shouldApplyAmounts = false;

    if (input.status === "VOIDED") {
      try {
        const voidState = nextPurchaseVoidState(before, input.voidScope);
        nextAmounts = {
          amountCents: voidState.amountCents,
          specialTicketAmountCents: voidState.specialTicketAmountCents,
        };
        nextPaymentAmounts = {
          regularPaymentMethod: voidState.regularPaymentMethod,
          regularWechatAmountCents: voidState.regularWechatAmountCents,
          regularDistributionAmountCents: voidState.regularDistributionAmountCents,
          regularAlipayAmountCents: voidState.regularAlipayAmountCents,
        };
        nextStatus = voidState.status;
        shouldApplyAmounts = true;
      } catch (error) {
        return fail(error instanceof Error ? error.message : "作废失败");
      }
    } else if (input.amount !== undefined) {
      const incomingAmountCents = yuanToCents(input.amount);
      let incomingPaymentAmounts: RegularPaymentAmounts | null;
      try {
        incomingPaymentAmounts = incomingRegularPaymentAmounts(input, incomingAmountCents);
      } catch (error) {
        return fail(error instanceof Error ? error.message : "支付方式金额无效");
      }
      nextAmounts = nextPurchaseAmounts(before, incomingAmountCents, Boolean(input.isSpecialTicket));
      nextPaymentAmounts = nextRegularPaymentAmounts(before, incomingPaymentAmounts, Boolean(input.isSpecialTicket));
      shouldApplyAmounts = true;
    }

    const requestAction = input.status === "VOIDED" && nextStatus === "VOIDED" ? "VOID" : "UPDATE";
    const nextOwner = user.role === "SALESPERSON"
      ? purchaseOwnerData(before.customer)
      : purchaseOwnerData(before);
    if (user.role === "SALESPERSON" && await requiresApproval(before.customer.salespersonId, before.businessDate)) {
      const pending = await prisma.$transaction(async (tx) => {
        const superseded = await supersedePendingAdjustments(tx, {
          purchaseId: before.id,
          customerId: before.customerId,
          businessDate: before.businessDate,
          sessionKey: before.sessionKey,
          variantKey: before.variantKey,
        });
        const requested = await tx.purchaseAdjustmentRequest.create({
          data: {
            purchaseId: before.id,
            salespersonId: before.customer.salespersonId,
            customerId: before.customerId,
            groupId: before.customer.groupId,
            businessDate: before.businessDate,
            sessionKey: before.sessionKey,
            variantKey: before.variantKey,
            action: requestAction,
            amountCents: nextAmounts.amountCents,
            specialTicketAmountCents: nextAmounts.specialTicketAmountCents,
            ...nextPaymentAmounts,
            note: input.note === undefined ? before.note : input.note,
            before: jsonSafe(before) as any,
            after: jsonSafe({
              purchaseId: before.id,
              sessionKey: before.sessionKey,
              variantKey: before.variantKey,
              amountCents: nextAmounts.amountCents,
              specialTicketAmountCents: nextAmounts.specialTicketAmountCents,
              ...nextPaymentAmounts,
              isSpecialTicket: input.isSpecialTicket,
              note: input.note === undefined ? before.note : input.note,
              status: nextStatus,
              voidScope: input.voidScope,
            }) as any,
          },
          include: { customer: { select: { name: true } }, group: { select: { name: true } }, salesperson: { select: { displayName: true } } },
        });
        return { requested, supersededCount: superseded.count };
      });
      const { requested, supersededCount } = pending;
      await audit(request, user.id, "REQUEST", "PurchaseAdjustmentRequest", requested.id, before, requested);
      if (supersededCount) {
        await audit(request, user.id, "SUPERSEDE", "PurchaseAdjustmentRequest", requested.id, { supersededCount }, { latestRequestId: requested.id });
      }
      return adjustmentResponse(requested, supersededCount);
    }
    const shouldClearSpecialResolution = shouldApplyAmounts && (nextStatus === "VOIDED" || nextAmounts.specialTicketAmountCents <= 0n);
    const changed = await prisma.$transaction(async (tx) => {
      const affectedSalespersonIds = [...new Set([before.salespersonId, before.customer.salespersonId])];
      await lockDailyCloses(tx, affectedSalespersonIds.map((salespersonId) => ({ salespersonId, businessDate: before.businessDate })));
      if (user.role === "SALESPERSON") {
        await assertDailyCloseUnconfirmedAfterLock(tx, before.customer.salespersonId, before.businessDate);
      }
      const updateResult = await tx.purchase.updateMany({
        where: { id: input.id, version: input.version },
        data: {
          amountCents: shouldApplyAmounts ? nextAmounts.amountCents : undefined,
          specialTicketAmountCents: shouldApplyAmounts ? nextAmounts.specialTicketAmountCents : undefined,
          regularPaymentMethod: shouldApplyAmounts ? nextPaymentAmounts.regularPaymentMethod : undefined,
          regularWechatAmountCents: shouldApplyAmounts ? nextPaymentAmounts.regularWechatAmountCents : undefined,
          regularDistributionAmountCents: shouldApplyAmounts ? nextPaymentAmounts.regularDistributionAmountCents : undefined,
          regularAlipayAmountCents: shouldApplyAmounts ? nextPaymentAmounts.regularAlipayAmountCents : undefined,
          note: input.note,
          status: input.status === "VOIDED" ? nextStatus : input.status,
          ...nextOwner,
          version: { increment: 1 },
        },
      });
      if (updateResult.count && shouldClearSpecialResolution) {
        await tx.specialTicketPayoutResolution.deleteMany({ where: { purchaseId: input.id } });
      }
      if (updateResult.count) {
        await supersedePendingAdjustments(tx, {
          purchaseId: before.id,
          customerId: before.customerId,
          businessDate: before.businessDate,
          sessionKey: before.sessionKey,
          variantKey: before.variantKey,
        });
        if (user.role !== "SALESPERSON") {
          for (const salespersonId of affectedSalespersonIds) {
            await markDailyCloseChangedAfterLock(tx, salespersonId, before.businessDate);
          }
        }
      }
      return updateResult;
    });
    if (!changed.count) {
      const current = await prisma.purchase.findUnique({ where: { id: input.id } });
      return fail("数据已被其他设备修改，请处理同步冲突", 409, { current });
    }
    const updated = await prisma.purchase.findUniqueOrThrow({ where: { id: input.id }, include: purchaseResponseInclude });
    await audit(request, user.id, requestAction, "Purchase", updated.id, before, updated);
    return ok(updated);
  });
}
