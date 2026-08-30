import "dotenv/config";
import { PrismaClient, Role } from "@prisma/client";
import argon2 from "argon2";
import { addDays, dateKey, businessDate, todayKey } from "../lib/dates";
import { calculatePayoutCents } from "../lib/money";
import { encryptField, identityHash } from "../lib/security";

const prisma = new PrismaClient();

async function main() {
  const seedPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!seedPassword || seedPassword.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD must contain at least 12 characters");
  }
  const passwordHash = await argon2.hash(seedPassword, {
    type: argon2.argon2id,
  });

  const admin = await prisma.user.upsert({
    where: { username: "admin" },
    update: { passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } },
    create: {
      username: "admin",
      displayName: "总管理员",
      passwordHash,
      role: Role.SUPER_ADMIN,
    },
  });

  const sales = await prisma.user.upsert({
    where: { username: "zhangsan" },
    update: { passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } },
    create: {
      username: "zhangsan",
      displayName: "张三",
      passwordHash,
      role: Role.SALESPERSON,
      portalSlug: "zhangsan",
    },
  });

  const group = await prisma.salesGroup.findFirst({
    where: { salespersonId: sales.id, name: "客户一群", status: { not: "ARCHIVED" } },
  }) ?? await prisma.salesGroup.create({ data: { name: "客户一群", salespersonId: sales.id } });

  const sampleCustomers = [
    ["王哥", "13800000001", "wang-ge"],
    ["李姐", "13800000002", "lijie88"],
    ["阿强", "13800000003", "aqiang"],
    ["小陈", "13800000004", "chenchen"],
    ["老周", "13800000005", "laozhou"],
  ];
  const customers = [];
  for (const [name, phone, wechat] of sampleCustomers) {
    customers.push(
      await prisma.customer.findFirst({ where: { phoneHash: identityHash(phone), status: { not: "ARCHIVED" } } })
      ?? await prisma.customer.create({
        data: {
        name,
        phoneEncrypted: encryptField(phone),
        phoneHash: identityHash(phone),
        wechatEncrypted: encryptField(wechat),
        wechatHash: identityHash(wechat),
        salespersonId: sales.id,
        groupId: group.id,
      },
      }),
    );
  }

  const results = [
    "HIT", "HIT", "MISS", "MISS", "MISS", "HIT", "HIT",
    "MISS", "HIT", "HIT", "HIT", "MISS", "MISS", "HIT",
    "HIT", "MISS", "MISS", "MISS", "HIT", "HIT", "PENDING",
  ] as const;
  const start = addDays(businessDate(todayKey()), -(results.length - 1));
  const plans = [];
  for (let index = 0; index < results.length; index += 1) {
    const day = addDays(start, index);
    const odds = (1.68 + (index % 5) * 0.03).toFixed(2);
    plans.push(await prisma.dailyPlan.upsert({
      where: { businessDate_sessionKey_variantKey: { businessDate: day, sessionKey: "default", variantKey: "A" } },
      update: { title: `演示方案 ${index + 1}`, odds, result: results[index], note: "本地测试演示数据" },
      create: { businessDate: day, title: `演示方案 ${index + 1}`, odds, result: results[index], note: "本地测试演示数据", createdById: admin.id },
    }));

    const previous = index > 0 ? results[index - 1] : "PENDING";
    const followerCount = previous === "HIT" ? 5 : previous === "MISS" ? 2 : 3;
    for (let customerIndex = 0; customerIndex < followerCount; customerIndex += 1) {
      const customer = customers[customerIndex];
      await prisma.purchase.upsert({
        where: { customerId_businessDate_sessionKey_variantKey: { customerId: customer.id, businessDate: day, sessionKey: "default", variantKey: "A" } },
        update: {},
        create: {
          clientId: `seed-${dateKey(day)}-${customerIndex}`,
          businessDate: day,
          amountCents: BigInt(8000 + customerIndex * 3000 + (previous === "HIT" ? 4000 : 0)),
          note: "演示购买记录",
          customerId: customer.id,
          salespersonId: sales.id,
          groupId: group.id,
        },
      });
    }
  }

  const paidPlan = plans.find((plan) => plan.result === "HIT");
  if (paidPlan) {
    const paidPurchase = await prisma.purchase.findFirst({ where: { businessDate: paidPlan.businessDate, status: "ACTIVE" } });
    if (paidPurchase) {
      await prisma.payoutConfirmation.upsert({
        where: { clientId: "seed-paid-payout" },
        update: {},
        create: {
          clientId: "seed-paid-payout",
          planId: paidPlan.id,
          purchaseId: paidPurchase.id,
          amountCents: paidPlan.odds ? calculatePayoutCents(paidPurchase.amountCents, paidPlan.odds.toString()) : 0n,
          confirmedById: sales.id,
        },
      });
    }
  }

  await prisma.systemSetting.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });

  console.log(`Seed complete. Admin: ${admin.username}; sales portal: /${sales.portalSlug}`);
}

main().finally(() => prisma.$disconnect());
