import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export const customerMediaKinds = ["wechat", "alipay"] as const;
export type CustomerMediaKind = typeof customerMediaKinds[number];
export type CustomerMediaFlags = { wechat: boolean; alipay: boolean };

export async function customerMediaFlags(customerIds: string[]) {
  if (!customerIds.length) return new Map<string, CustomerMediaFlags>();
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    wechat: boolean;
    alipay: boolean;
  }>>(Prisma.sql`
    SELECT
      "id"::text AS "id",
      COALESCE("wechatQrUrl" <> '', false) AS "wechat",
      COALESCE("alipayQrUrl" <> '', false) AS "alipay"
    FROM "Customer"
    WHERE "id" IN (${Prisma.join(customerIds.map((id) => Prisma.sql`${id}::uuid`))})
  `);
  return new Map(rows.map((row) => [row.id, { wechat: row.wechat, alipay: row.alipay }]));
}

export function customerMediaUrl(id: string, kind: CustomerMediaKind, version: number, portal: string) {
  return `/api/customers/${id}/media?kind=${kind}&v=${version}&portal=${encodeURIComponent(portal)}`;
}
