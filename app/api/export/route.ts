import type { NextRequest } from "next/server";
import { fail, withAuth } from "@/lib/api";
import { audit } from "@/lib/audit";
import { businessDate, todayKey } from "@/lib/dates";
import { centsToYuan } from "@/lib/money";
import { prisma } from "@/lib/prisma";

function csv(value: unknown) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role === "SALESPERSON") return fail("销售不能导出全公司数据", 403);
    const url = new URL(request.url);
    const from = url.searchParams.get("from") ?? `${todayKey().slice(0, 7)}-01`;
    const to = url.searchParams.get("to") ?? todayKey();
    const rows = await prisma.purchase.findMany({
      where: { businessDate: { gte: businessDate(from), lte: businessDate(to) } },
      include: { customer: { select: { name: true } }, salesperson: { select: { displayName: true } }, group: { select: { name: true } } },
      orderBy: [{ businessDate: "asc" }, { salesperson: { displayName: "asc" } }],
    });
    const lines = [
      ["日期", "销售", "群", "客户", "实付金额", "状态", "备注"].map(csv).join(","),
      ...rows.map((row) => [
        row.businessDate.toISOString().slice(0, 10),
        row.salesperson.displayName,
        row.group.name,
        row.customer.name,
        centsToYuan(row.amountCents),
        row.status === "ACTIVE" ? "有效" : "作废",
        row.note ?? "",
      ].map(csv).join(",")),
    ];
    await audit(request, user.id, "EXPORT", "Purchase", `${from}:${to}`, undefined, { rows: rows.length });
    return new Response(`\uFEFF${lines.join("\r\n")}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="purchases-${from}-${to}.csv"`,
      },
    }) as any;
  });
}
