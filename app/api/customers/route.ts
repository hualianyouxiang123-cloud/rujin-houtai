import { Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { customerEffectiveFollowRate } from "@/lib/analytics";
import {
  buildContactConflict,
  contactLockKeys,
  type ContactConflict,
  type ContactMatchRecord,
} from "@/lib/customer-contact";
import { customerMediaFlags, customerMediaUrl, type CustomerMediaFlags } from "@/lib/customer-media";
import { addDays, businessDate, dateKey, todayKey } from "@/lib/dates";
import { markDailyCloseChanged } from "@/lib/daily-close";
import { decryptField, encryptField, identityHash } from "@/lib/security";
import { orderDayCountsByCustomer } from "@/lib/follow-metrics";
import { prisma } from "@/lib/prisma";

type RecentPurchase = {
  customerId: string;
  salespersonId: string;
  businessDate: Date;
  amountCents: bigint;
  status: "ACTIVE" | "VOIDED";
};

const customerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  remarkName: z.string().trim().max(80).optional(),
  wechatQrUrl: z.string().trim().max(2_000_000).optional(),
  alipayQrUrl: z.string().trim().max(2_000_000).optional(),
  acquiredAt: z.string().trim().optional(),
  phone: z.string().trim().max(40).optional(),
  wechat: z.string().trim().max(80).optional(),
  groupId: z.string().uuid(),
  note: z.string().trim().max(1000).optional(),
  forceDuplicateArchivedContact: z.boolean().optional(),
});

const updateSchema = customerSchema.partial().extend({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
  archivedReason: z.string().trim().max(500).optional(),
});

const deleteSchema = z.object({
  id: z.string().uuid(),
  performanceMode: z.enum(["KEEP", "CLEAR"]).default("KEEP"),
});

function presentCustomer(customer: any, portal = "", flags?: CustomerMediaFlags, stats?: unknown) {
  const media = flags ?? {
    wechat: Boolean(customer.wechatQrUrl),
    alipay: Boolean(customer.alipayQrUrl),
  };
  const rest = { ...customer };
  delete rest.wechatQrUrl;
  delete rest.alipayQrUrl;
  return {
    ...rest,
    phone: decryptField(customer.phoneEncrypted),
    wechat: decryptField(customer.wechatEncrypted),
    wechatQrUrl: media.wechat ? customerMediaUrl(customer.id, "wechat", customer.version, portal) : null,
    alipayQrUrl: media.alipay ? customerMediaUrl(customer.id, "alipay", customer.version, portal) : null,
    ...(stats ? { stats } : {}),
    phoneEncrypted: undefined,
    wechatEncrypted: undefined,
    phoneHash: undefined,
    wechatHash: undefined,
  };
}

function nullableBusinessDate(value?: string) {
  if (!value) return null;
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

function contactHashes(input: { phone?: string | null; wechat?: string | null }) {
  return {
    phoneHash: input.phone ? identityHash(input.phone) : null,
    wechatHash: input.wechat ? identityHash(input.wechat) : null,
  };
}

class ContactReuseError extends Error {
  constructor(public conflict: ContactConflict) {
    super(conflict.message);
  }
}

async function lockContactHashes(tx: Prisma.TransactionClient, hashes: ReturnType<typeof contactHashes>) {
  for (const key of contactLockKeys(hashes)) {
    await tx.$queryRaw(Prisma.sql`
      SELECT 1 AS "locked"
      FROM (SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))) AS "contactLock"
    `);
  }
}

async function validateContactReuse({
  tx,
  phone,
  wechat,
  forceDuplicateArchivedContact,
  excludeCustomerId,
}: {
  tx: Prisma.TransactionClient;
  phone?: string | null;
  wechat?: string | null;
  forceDuplicateArchivedContact?: boolean;
  excludeCustomerId?: string;
}) {
  const hashes = contactHashes({ phone, wechat });
  const { phoneHash, wechatHash } = hashes;
  const or = [
    phoneHash ? { phoneHash } : null,
    wechatHash ? { wechatHash } : null,
  ].filter(Boolean) as Array<{ phoneHash: string } | { wechatHash: string }>;
  if (!or.length) return null;

  await lockContactHashes(tx, hashes);
  const matches = await tx.customer.findMany({
    where: {
      OR: or,
      deletedAt: null,
      ...(excludeCustomerId ? { id: { not: excludeCustomerId } } : {}),
    },
    select: {
      id: true,
      name: true,
      remarkName: true,
      status: true,
      archivedAt: true,
      salesperson: { select: { displayName: true } },
      group: { select: { name: true } },
      phoneHash: true,
      wechatHash: true,
    },
    take: 10,
  });
  return buildContactConflict(matches as ContactMatchRecord[], hashes, forceDuplicateArchivedContact);
}

function contactConflictResponse(conflict: ContactConflict) {
  return fail(conflict.message, 409, conflict);
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    const url = new URL(request.url);
    const search = url.searchParams.get("search")?.trim();
    const portal = request.headers.get("x-portal") ?? "";
    const customers = await prisma.customer.findMany({
      where: {
        deletedAt: null,
        ...(user.role === "SALESPERSON" ? { salespersonId: user.id } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" as const } },
                { remarkName: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        remarkName: true,
        acquiredAt: true,
        phoneEncrypted: true,
        phoneHash: true,
        wechatEncrypted: true,
        wechatHash: true,
        status: true,
        note: true,
        archivedAt: true,
        archivedReason: true,
        salespersonId: true,
        groupId: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        group: { select: { id: true, name: true, status: true } },
        salesperson: { select: { id: true, displayName: true, portalSlug: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 1000,
    });
    const ids = customers.map((customer) => customer.id);
    const end = businessDate(todayKey());
    const start = addDays(end, -29);
    const currentMonthStart = businessDate(`${todayKey().slice(0, 7)}-01`);
    const purchaseWindowStart = currentMonthStart < start ? currentMonthStart : start;
    const [media, totalRows, recentPurchases] = await Promise.all([
      customerMediaFlags(ids),
      ids.length ? prisma.purchase.groupBy({
        by: ["customerId"],
        where: { customerId: { in: ids }, status: "ACTIVE" },
        _count: { _all: true },
        _sum: { amountCents: true },
      }) : Promise.resolve([]),
      ids.length ? prisma.purchase.findMany({
        where: { customerId: { in: ids }, status: "ACTIVE", businessDate: { gte: purchaseWindowStart, lte: end } },
        select: { customerId: true, salespersonId: true, businessDate: true, amountCents: true, status: true },
      }) as Promise<RecentPurchase[]> : Promise.resolve([] as RecentPurchase[]),
    ]);
    const totalMap = new Map(totalRows.map((row) => [row.customerId, row]));
    const monthlyOrderDaysMap = orderDayCountsByCustomer(recentPurchases, currentMonthStart, end);
    const monthlyMap = new Map<string, bigint>();
    const recentMap = new Map<string, typeof recentPurchases>();
    const todayAmountMap = new Map<string, bigint>();
    const currentTodayKey = todayKey();
    for (const purchase of recentPurchases) {
      const key = purchase.customerId;
      if (purchase.businessDate >= currentMonthStart) {
        monthlyMap.set(key, (monthlyMap.get(key) ?? 0n) + purchase.amountCents);
      }
      if (purchase.businessDate >= start) {
        const rows = recentMap.get(key);
        if (rows) rows.push(purchase);
        else recentMap.set(key, [purchase]);
      }
      if (dateKey(purchase.businessDate) === currentTodayKey) {
        todayAmountMap.set(key, (todayAmountMap.get(key) ?? 0n) + purchase.amountCents);
      }
    }
    return ok(customers.map((customer) => {
      const key = customer.id;
      const recent = recentMap.get(key) ?? [];
      const total = totalMap.get(key);
      const follow = customerEffectiveFollowRate(
        recent.map((purchase) => ({ ...purchase, customerId: customer.id })),
        end,
        30,
        customer.createdAt > start ? customer.createdAt : start,
      );
      return presentCustomer(customer, portal, media.get(customer.id), {
        followRate: Math.round(follow.rate),
        denominatorDays: follow.denominatorDays,
        todayAmountCents: todayAmountMap.get(key) ?? 0n,
        monthlyAmountCents: monthlyMap.get(key) ?? 0n,
        monthlyOrderDays: monthlyOrderDaysMap.get(key) ?? 0,
        cumulativeAmountCents: total?._sum.amountCents ?? 0n,
        activePurchaseCount: total?._count._all ?? 0,
      });
    }));
  });
}

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("客户由销售自行新增和管理", 403);
    const input = customerSchema.parse(await request.json());
    const group = await prisma.salesGroup.findUniqueOrThrow({ where: { id: input.groupId } });
    if (group.salespersonId !== user.id) return fail("无权使用该客户群", 403);
    if (group.status !== "ACTIVE") return fail("无效客户群不能新增客户");
    if (group.deletedAt) return fail("客户群已彻底删除，不能新增客户", 409);
    try {
      const created = await prisma.$transaction(async (tx) => {
        const contactConflict = await validateContactReuse({ tx, ...input });
        if (contactConflict) throw new ContactReuseError(contactConflict);
        const customer = await tx.customer.create({
          data: {
            name: input.name,
            remarkName: input.remarkName || null,
            wechatQrUrl: input.wechatQrUrl || null,
            alipayQrUrl: input.alipayQrUrl || null,
            acquiredAt: nullableBusinessDate(input.acquiredAt),
            phoneEncrypted: input.phone ? encryptField(input.phone) : null,
            phoneHash: input.phone ? identityHash(input.phone) : null,
            wechatEncrypted: input.wechat ? encryptField(input.wechat) : null,
            wechatHash: input.wechat ? identityHash(input.wechat) : null,
            note: input.note || null,
            groupId: group.id,
            salespersonId: group.salespersonId,
          },
          include: {
            group: { select: { id: true, name: true, status: true } },
            salesperson: { select: { id: true, displayName: true, portalSlug: true } },
          },
        });
        return customer;
      });
      await audit(request, user.id, "CREATE", "Customer", created.id, undefined, created);
      return ok(presentCustomer(created), { status: 201 });
    } catch (error) {
      if (error instanceof ContactReuseError) return contactConflictResponse(error.conflict);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const conflict = await prisma.$transaction(async (tx) => validateContactReuse({ tx, ...input }));
        if (conflict) return contactConflictResponse(conflict);
        return fail("手机号或微信号已被其他请求占用，请刷新后核对客户归属", 409);
      }
      throw error;
    }
  });
}

export async function PATCH(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("客户由销售自行修改", 403);
    const input = updateSchema.parse(await request.json());
    const before = await prisma.customer.findUniqueOrThrow({ where: { id: input.id } });
    if (before.salespersonId !== user.id) return fail("无权修改该客户", 403);
    if (before.deletedAt) return fail("客户已彻底删除，不能修改或恢复");
    if (before.phoneEncrypted && input.phone !== undefined && !input.phone) {
      return fail("已用于网站认领的手机号不能清空，可以改为新的有效手机号", 409);
    }

    let groupId = before.groupId;
    if (input.groupId) {
      const group = await prisma.salesGroup.findUniqueOrThrow({ where: { id: input.groupId } });
      if (group.salespersonId !== before.salespersonId) return fail("客户不能转移给其他销售", 403);
      if (group.status !== "ACTIVE") return fail("不能移动到无效客户群");
      if (group.deletedAt) return fail("客户群已彻底删除，不能移入", 409);
      groupId = group.id;
    }

    if (before.version !== input.version) {
      const current = await prisma.customer.findUnique({ where: { id: input.id } });
      return fail("数据已被其他设备修改，请刷新后再处理", 409, { current });
    }

    const data: Prisma.CustomerUpdateInput = {
      version: { increment: 1 },
    };
    if (groupId !== before.groupId) data.group = { connect: { id: groupId } };
    if (input.name !== undefined) data.name = input.name;
    if (input.remarkName !== undefined) data.remarkName = input.remarkName || null;
    if (input.wechatQrUrl !== undefined) data.wechatQrUrl = input.wechatQrUrl || null;
    if (input.alipayQrUrl !== undefined) data.alipayQrUrl = input.alipayQrUrl || null;
    if (input.acquiredAt !== undefined) data.acquiredAt = nullableBusinessDate(input.acquiredAt);
    const shouldCheckContact = input.phone !== undefined
      || input.wechat !== undefined
      || (before.status === "ARCHIVED" && input.status !== undefined && input.status !== "ARCHIVED");
    const contactInput = {
      phone: input.phone !== undefined ? input.phone : decryptField(before.phoneEncrypted),
      wechat: input.wechat !== undefined ? input.wechat : decryptField(before.wechatEncrypted),
      forceDuplicateArchivedContact: input.forceDuplicateArchivedContact,
      excludeCustomerId: before.id,
    };
    if (input.phone !== undefined) {
      data.phoneEncrypted = input.phone ? encryptField(input.phone) : null;
      data.phoneHash = input.phone ? identityHash(input.phone) : null;
    }
    if (input.wechat !== undefined) {
      data.wechatEncrypted = input.wechat ? encryptField(input.wechat) : null;
      data.wechatHash = input.wechat ? identityHash(input.wechat) : null;
    }
    if (input.note !== undefined) data.note = input.note || null;
    if (input.status !== undefined) {
      data.status = input.status;
      if (input.status === "ARCHIVED") {
        data.archivedAt = before.archivedAt ?? new Date();
        data.archivedReason = input.archivedReason || before.archivedReason || "设为无效客户";
      } else if (before.status === "ARCHIVED") {
        data.archivedAt = null;
        data.archivedReason = null;
        data.deletedAt = null;
      }
    } else if (input.archivedReason !== undefined) {
      data.archivedReason = input.archivedReason || null;
    }

    try {
      const updated = await prisma.$transaction(async (tx) => {
        if (shouldCheckContact) {
          const contactConflict = await validateContactReuse({ tx, ...contactInput });
          if (contactConflict) throw new ContactReuseError(contactConflict);
        }
        const customer = await tx.customer.update({
          where: { id: input.id },
          data,
          include: {
            group: { select: { id: true, name: true, status: true } },
            salesperson: { select: { id: true, displayName: true, portalSlug: true } },
          },
        });
        return customer;
      });
      await audit(request, user.id, input.status === "ARCHIVED" ? "ARCHIVE" : "UPDATE", "Customer", updated.id, before, updated);
      return ok(presentCustomer(updated));
    } catch (error) {
      if (error instanceof ContactReuseError) return contactConflictResponse(error.conflict);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const conflict = await prisma.$transaction(async (tx) => validateContactReuse({ tx, ...contactInput }));
        if (conflict) return contactConflictResponse(conflict);
        return fail("手机号或微信号已被其他请求占用，请刷新后核对客户归属", 409);
      }
      throw error;
    }
  });
}

export async function DELETE(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SALESPERSON") return fail("客户由销售自行删除", 403);
    const input = deleteSchema.parse(await request.json());
    const before = await prisma.customer.findUniqueOrThrow({
      where: { id: input.id },
      include: { group: { select: { id: true, name: true, status: true } }, salesperson: { select: { id: true, displayName: true, portalSlug: true } } },
    });
    if (before.salespersonId !== user.id) return fail("无权删除该客户", 403);
    if (before.status !== "ARCHIVED") return fail("只有无效客户才能彻底删除");
    if (before.deletedAt) return ok({ id: before.id, deletedAt: before.deletedAt, performanceMode: input.performanceMode });

    const activePurchaseCount = await prisma.purchase.count({
      where: { customerId: before.id, status: "ACTIVE" },
    });
    const activePurchases = input.performanceMode === "CLEAR"
      ? await prisma.purchase.findMany({
          where: { customerId: before.id, status: "ACTIVE" },
          select: { id: true, businessDate: true, amountCents: true },
          orderBy: { businessDate: "asc" },
        })
      : [];
    const affectedDateKeys = [...new Set(activePurchases.map((purchase) => dateKey(purchase.businessDate)))];

    const result = await prisma.$transaction(async (tx) => {
      const cleared = input.performanceMode === "CLEAR"
        ? await tx.purchase.updateMany({
            where: { customerId: before.id, status: "ACTIVE" },
            data: { status: "VOIDED", version: { increment: 1 } },
          })
        : { count: 0 };

      if (input.performanceMode === "CLEAR") {
        for (const key of affectedDateKeys) {
          await markDailyCloseChanged(tx, before.salespersonId, businessDate(key));
        }
      }

      const deleted = await tx.customer.update({
        where: { id: before.id },
        data: {
          status: "ARCHIVED",
          archivedAt: before.archivedAt ?? new Date(),
          archivedReason: input.performanceMode === "CLEAR" ? "客户已彻底删除，历史业绩已清空" : "客户已彻底删除，历史业绩保留",
          deletedAt: new Date(),
          version: { increment: 1 },
        },
        include: {
          group: { select: { id: true, name: true, status: true } },
          salesperson: { select: { id: true, displayName: true, portalSlug: true } },
        },
      });

      return { deleted, clearedCount: cleared.count };
    });

    await audit(request, user.id, "HARD_DELETE", "Customer", result.deleted.id, before, result.deleted);
    if (input.performanceMode === "CLEAR") {
      await audit(request, user.id, "CLEAR_CUSTOMER_PERFORMANCE", "Customer", result.deleted.id, {
        activePurchaseCount,
        affectedPurchaseIds: activePurchases.map((purchase) => purchase.id),
      }, {
        clearedPurchaseCount: result.clearedCount,
        affectedDates: affectedDateKeys,
      });
    }

    return ok({
      id: result.deleted.id,
      deletedAt: result.deleted.deletedAt,
      performanceMode: input.performanceMode,
      clearedPurchaseCount: result.clearedCount,
      preservedPurchaseCount: input.performanceMode === "KEEP" ? activePurchaseCount : 0,
    });
  });
}
