import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canManagePlans } from "@/lib/auth";
import { businessDate } from "@/lib/dates";
import {
  DEFAULT_SESSION_KEY,
  DEFAULT_SESSION_NAME,
  DEFAULT_VARIANT_KEY,
  DEFAULT_VARIANT_NAME,
  MULTI_VARIANT_PLANS_ENABLED,
  normalizeSessionKey,
  normalizeVariantKey,
} from "@/lib/plan-sessions";
import { normalizeFinalScore, resolvedPlanFinalScore } from "@/lib/plan-score";
import { planDeletionBlockedReason } from "@/lib/plan-deletion";
import { prisma } from "@/lib/prisma";

const finalScoreSchema = z.preprocess(
  (value) => value === "" || value === null || value === undefined ? null : value,
  z.string().max(20).transform((value, context) => {
    try {
      return normalizeFinalScore(value);
    } catch (error) {
      context.addIssue({ code: "custom", message: error instanceof Error ? error.message : "最终比分格式不正确" });
      return z.NEVER;
    }
  }).nullable(),
).optional();

const createSchema = z.object({
  businessDate: z.string(),
  sessionKey: z.string().trim().max(40).optional(),
  sessionName: z.string().trim().min(1).max(40).optional(),
  variantKey: z.string().trim().max(20).optional(),
  variantName: z.string().trim().min(1).max(40).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(1000).optional(),
  odds: z.preprocess(
    (value) => value === "" || value === null || value === undefined ? null : value,
    z.coerce.number().positive().refine((value) => (value.toString().split(".")[1]?.length ?? 0) <= 4, "赔率最多四位小数").nullable(),
  ),
  result: z.enum(["PENDING", "HIT", "MISS"]).default("PENDING"),
  finalScore: finalScoreSchema,
});

const updateSchema = createSchema.partial().extend({
  id: z.string().uuid(),
  version: z.number().int().positive(),
});

const deleteSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  scope: z.enum(["PLAN", "SESSION"]),
});

export async function GET(request: NextRequest) {
  return withAuth(request, async () => {
    const url = new URL(request.url);
    const date = url.searchParams.get("date");
    if (date) {
      const plans = await prisma.dailyPlan.findMany({
        where: { businessDate: businessDate(date) },
        include: { createdBy: { select: { id: true, displayName: true } } },
        orderBy: [{ sortOrder: "asc" }, { variantKey: "asc" }, { createdAt: "asc" }],
      });
      return ok(plans);
    }
    const plans = await prisma.dailyPlan.findMany({
      include: { createdBy: { select: { id: true, displayName: true } } },
      orderBy: [{ businessDate: "desc" }, { sortOrder: "asc" }, { variantKey: "asc" }, { createdAt: "asc" }],
      take: 240,
    });
    return ok(plans);
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManagePlans(user.role)) return fail("无权修改全公司方案", 403);
    const input = createSchema.parse(await request.json());
    const date = businessDate(input.businessDate);
    const existingForDate = await prisma.dailyPlan.findMany({
      where: { businessDate: date },
      orderBy: [{ sortOrder: "asc" }, { variantKey: "asc" }, { createdAt: "asc" }],
    });
    const sessions = [...new Map(existingForDate.map((plan) => [plan.sessionKey, plan])).values()]
      .sort((left, right) => left.sortOrder - right.sortOrder || left.createdAt.getTime() - right.createdAt.getTime());
    const nextIndex = sessions.length + 1;
    const sessionKey = input.sessionKey
      ? normalizeSessionKey(input.sessionKey)
      : sessions.length === 0
        ? DEFAULT_SESSION_KEY
        : normalizeSessionKey(`session-${nextIndex}`);
    const sessionPlans = existingForDate.filter((plan) => plan.sessionKey === sessionKey);
    const primaryPlan = sessionPlans.find((plan) => plan.variantKey === DEFAULT_VARIANT_KEY) ?? sessionPlans[0];
    if (!MULTI_VARIANT_PLANS_ENABLED && sessionPlans.length > 0) {
      return fail("当前每个场次只能有一个方案，如需另一场比赛请新增场次", 409, { current: primaryPlan });
    }
    const variantKey = MULTI_VARIANT_PLANS_ENABLED
      ? input.variantKey
        ? normalizeVariantKey(input.variantKey)
        : sessionPlans.length === 0
          ? DEFAULT_VARIANT_KEY
          : normalizeVariantKey(String.fromCharCode(65 + sessionPlans.length))
      : DEFAULT_VARIANT_KEY;
    const existing = sessionPlans.find((plan) => plan.variantKey === variantKey);
    if (existing) return fail("该场次的这个方案已经存在，请直接修改", 409, { current: existing });

    const finalScore = resolvedPlanFinalScore(input.result, input.finalScore);
    if (input.result !== "PENDING" && !finalScore) return fail("设置红黑结果时必须填写最终比分");

    const created = await prisma.dailyPlan.create({
      data: {
        businessDate: date,
        sessionKey,
        sessionName: primaryPlan?.sessionName ?? (input.sessionName?.trim() || (sessions.length === 0 ? DEFAULT_SESSION_NAME : `第${nextIndex}场`)),
        variantKey,
        variantName: MULTI_VARIANT_PLANS_ENABLED
          ? input.variantName?.trim() || (variantKey === DEFAULT_VARIANT_KEY ? DEFAULT_VARIANT_NAME : variantKey === "B" ? "激进" : `方案${variantKey}`)
          : "",
        sortOrder: primaryPlan?.sortOrder ?? input.sortOrder ?? (sessions.at(-1)?.sortOrder ?? -1) + 1,
        title: input.title,
        note: input.note,
        odds: input.odds,
        result: input.result,
        finalScore,
        createdById: user.id,
      },
    });
    await audit(request, user.id, "CREATE", "DailyPlan", created.id, undefined, created);
    return ok(created, { status: 201 });
  });
}

export async function PATCH(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManagePlans(user.role)) return fail("无权修改全公司方案", 403);
    const input = updateSchema.parse(await request.json());
    const before = await prisma.dailyPlan.findUniqueOrThrow({ where: { id: input.id } });
    const sessionPlans = await prisma.dailyPlan.findMany({
      where: { businessDate: before.businessDate, sessionKey: before.sessionKey },
      orderBy: [{ variantKey: "asc" }, { createdAt: "asc" }],
    });
    const showVariantDetails = MULTI_VARIANT_PLANS_ENABLED || sessionPlans.length > 1;
    const nextResult = input.result ?? before.result;
    const nextFinalScore = resolvedPlanFinalScore(nextResult, input.finalScore, before.finalScore);
    if (nextResult !== "PENDING" && !nextFinalScore) return fail("设置红黑结果时必须填写最终比分");
    if (input.businessDate && businessDate(input.businessDate).getTime() !== before.businessDate.getTime()) {
      return fail("已有方案不能修改日期，请在目标日期新增场次");
    }
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.dailyPlan.updateMany({
        where: { id: input.id, version: input.version },
        data: {
          variantName: showVariantDetails ? input.variantName : undefined,
          title: input.title,
          note: input.note,
          odds: input.odds,
          result: input.result,
          finalScore: nextFinalScore,
          version: { increment: 1 },
        },
      });
      if (!changed.count) return null;

      const sharedFieldsChanged = input.sessionName !== undefined
        || input.sortOrder !== undefined;
      if (sharedFieldsChanged) {
        await tx.dailyPlan.updateMany({
          where: {
            businessDate: before.businessDate,
            sessionKey: before.sessionKey,
            id: { not: input.id },
          },
          data: {
            sessionName: input.sessionName,
            sortOrder: input.sortOrder,
            version: { increment: 1 },
          },
        });
        await tx.dailyPlan.update({
          where: { id: input.id },
          data: {
            sessionName: input.sessionName,
            sortOrder: input.sortOrder,
          },
        });
      }
      return tx.dailyPlan.findUniqueOrThrow({ where: { id: input.id } });
    });
    if (!updated) {
      const current = await prisma.dailyPlan.findUnique({ where: { id: input.id } });
      return fail("方案已被其他管理员修改，请刷新后再处理", 409, { current });
    }
    await audit(request, user.id, "UPDATE", "DailyPlan", updated.id, { before, sessionPlans }, updated);
    return ok(updated);
  });
}

export async function DELETE(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (!canManagePlans(user.role)) return fail("无权删除全公司方案", 403);
    const input = deleteSchema.parse(await request.json());
    const before = await prisma.dailyPlan.findUniqueOrThrow({ where: { id: input.id } });
    if (before.version !== input.version) {
      return fail("方案已被其他管理员修改，请刷新后再处理", 409, { current: before });
    }

    const result = await prisma.$transaction(async (tx) => {
      const plans = input.scope === "SESSION"
        ? await tx.dailyPlan.findMany({
          where: { businessDate: before.businessDate, sessionKey: before.sessionKey },
          orderBy: [{ variantKey: "asc" }, { createdAt: "asc" }],
        })
        : [await tx.dailyPlan.findUniqueOrThrow({ where: { id: before.id } })];
      const variants = plans.map((plan) => ({ sessionKey: plan.sessionKey, variantKey: plan.variantKey }));
      const planIds = plans.map((plan) => plan.id);
      const [purchaseCount, adjustmentCount, payoutCount] = await Promise.all([
        tx.purchase.count({ where: { businessDate: before.businessDate, OR: variants } }),
        tx.purchaseAdjustmentRequest.count({ where: { businessDate: before.businessDate, OR: variants } }),
        tx.payoutConfirmation.count({ where: { planId: { in: planIds } } }),
      ]);
      const usage = {
        settledCount: plans.filter((plan) => plan.result !== "PENDING").length,
        purchaseCount,
        adjustmentCount,
        payoutCount,
      };
      const blockedReason = planDeletionBlockedReason(usage);
      if (blockedReason) return { blockedReason, usage, plans } as const;

      const deleted = await tx.dailyPlan.deleteMany({ where: { id: { in: planIds } } });
      if (deleted.count !== planIds.length) throw new Error("方案删除冲突，请刷新后重试");
      return { deletedCount: deleted.count, plans } as const;
    });

    if ("blockedReason" in result && result.blockedReason) return fail(result.blockedReason, 409, result.usage);
    await audit(
      request,
      user.id,
      input.scope === "SESSION" ? "DELETE_SESSION" : "DELETE",
      "DailyPlan",
      input.scope === "SESSION" ? `${before.businessDate.toISOString().slice(0, 10)}:${before.sessionKey}` : before.id,
      result.plans,
      undefined,
    );
    return ok({ scope: input.scope, deletedCount: result.deletedCount });
  });
}
