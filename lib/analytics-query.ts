import type { Prisma } from "@prisma/client";

export function buildAnalyticsPurchaseWhere({
  fetchStart,
  end,
  salespersonId,
  groupId,
  customerId,
}: {
  fetchStart: Date;
  end: Date;
  salespersonId?: string;
  groupId?: string;
  customerId?: string;
}): Prisma.PurchaseWhereInput {
  return {
    businessDate: { gte: fetchStart, lte: end },
    ...(salespersonId ? { salespersonId } : {}),
    ...(customerId ? { customerId } : groupId ? { customer: { is: { groupId } } } : {}),
  };
}
