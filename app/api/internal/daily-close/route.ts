import { fail } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST() {
  return fail("自动日结已停用，请由销售在入金明细中确认账目", 410);
}
