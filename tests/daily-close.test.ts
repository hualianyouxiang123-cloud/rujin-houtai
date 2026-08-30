import { describe, expect, it, vi } from "vitest";
import { buildRegularSessionAmounts, dailyCloseSnapshot, dailyCloseWindow, isProtectedDailyClose, lockDailyCloses, markDailyCloseChanged, resolveDailyCloseTarget } from "@/lib/daily-close";

describe("manual daily close", () => {
  it("protects confirmed and legacy changed closes", () => {
    expect(isProtectedDailyClose(null)).toBe(false);
    expect(isProtectedDailyClose({ status: "PENDING", changedAfterConfirmation: false })).toBe(false);
    expect(isProtectedDailyClose({ status: "CONFIRMED", changedAfterConfirmation: false })).toBe(true);
    expect(isProtectedDailyClose({ status: "PENDING", changedAfterConfirmation: true })).toBe(true);
  });

  it("builds a full snapshot and deduplicates customers across sessions", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        customerId: "customer-a",
        sessionKey: "early",
        variantKey: "A",
        amountCents: 15000n,
        specialTicketAmountCents: 5000n,
        regularWechatAmountCents: 10000n,
        regularDistributionAmountCents: 0n,
        regularAlipayAmountCents: 0n,
      },
      {
        customerId: "customer-a",
        sessionKey: "late",
        variantKey: "A",
        amountCents: 20000n,
        specialTicketAmountCents: 0n,
        regularWechatAmountCents: 0n,
        regularDistributionAmountCents: 0n,
        regularAlipayAmountCents: 20000n,
      },
      {
        customerId: "customer-b",
        sessionKey: "late",
        variantKey: "A",
        amountCents: 8000n,
        specialTicketAmountCents: 8000n,
        regularWechatAmountCents: 0n,
        regularDistributionAmountCents: 0n,
        regularAlipayAmountCents: 0n,
      },
    ]);
    const planFindMany = vi.fn().mockResolvedValue([
      { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "保守", sortOrder: 1 },
      { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "保守", sortOrder: 2 },
    ]);
    const snapshot = await dailyCloseSnapshot({ purchase: { findMany }, dailyPlan: { findMany: planFindMany } } as never, "salesperson", new Date("2026-08-09T00:00:00.000Z"));
    expect(snapshot).toEqual({
      purchaseCount: 2,
      receivedAmountCents: 43000n,
      regularAmountCents: 30000n,
      specialTicketAmountCents: 13000n,
      regularWechatAmountCents: 10000n,
      regularDistributionAmountCents: 0n,
      regularAlipayAmountCents: 20000n,
      regularSessionAmounts: [
        { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "", sortOrder: 1, amountCents: "10000" },
        { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "", sortOrder: 2, amountCents: "20000" },
      ],
    });
  });

  it("rolls the confirmation date at 11:00 Shanghai time", () => {
    expect(dailyCloseWindow(new Date("2026-08-10T02:59:59.000Z"))).toMatchObject({
      eligibleDateKey: "2026-08-09",
      nextRolloverAt: new Date("2026-08-10T03:00:00.000Z"),
    });
    expect(dailyCloseWindow(new Date("2026-08-10T03:00:00.000Z"))).toMatchObject({
      eligibleDateKey: "2026-08-10",
      nextRolloverAt: new Date("2026-08-11T03:00:00.000Z"),
    });
  });

  it("keeps the oldest unconfirmed date as the only active date", async () => {
    const client = {
      purchase: {
        groupBy: vi.fn().mockResolvedValue([
          { businessDate: new Date("2026-08-08T00:00:00.000Z") },
          { businessDate: new Date("2026-08-09T00:00:00.000Z") },
        ]),
      },
      dailyClose: {
        findMany: vi.fn().mockResolvedValue([
          { businessDate: new Date("2026-08-08T00:00:00.000Z"), status: "CONFIRMED", changedAfterConfirmation: false },
        ]),
      },
    };
    await expect(resolveDailyCloseTarget(client as never, "salesperson", new Date("2026-08-10T04:00:00.000Z"))).resolves.toMatchObject({
      eligibleDateKey: "2026-08-10",
      activeDateKey: "2026-08-09",
    });
  });

  it("keeps a confirmed date visible until the next 11:00 rollover", async () => {
    const client = {
      purchase: { groupBy: vi.fn().mockResolvedValue([{ businessDate: new Date("2026-08-09T00:00:00.000Z") }]) },
      dailyClose: {
        findMany: vi.fn().mockResolvedValue([
          { businessDate: new Date("2026-08-09T00:00:00.000Z"), status: "CONFIRMED", changedAfterConfirmation: false },
        ]),
      },
    };
    await expect(resolveDailyCloseTarget(client as never, "salesperson", new Date("2026-08-10T02:59:59.000Z"))).resolves.toMatchObject({
      activeDateKey: "2026-08-09",
    });
    await expect(resolveDailyCloseTarget(client as never, "salesperson", new Date("2026-08-10T03:00:00.000Z"))).resolves.toMatchObject({
      activeDateKey: "2026-08-10",
    });
  });

  it("includes zero-amount planned sessions in the regular amount breakdown", () => {
    expect(buildRegularSessionAmounts(
      [{ sessionKey: "early", variantKey: "A", amountCents: 15000n, specialTicketAmountCents: 5000n }],
      [
        { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "保守", sortOrder: 1 },
        { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "保守", sortOrder: 2 },
      ],
    )).toEqual([
      { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "", sortOrder: 1, amountCents: "10000" },
      { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "", sortOrder: 2, amountCents: "0" },
    ]);
  });

  it("keeps plan variants separate while preserving one daily customer count", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { customerId: "customer-a", sessionKey: "early", variantKey: "A", amountCents: 10000n, specialTicketAmountCents: 0n, regularWechatAmountCents: 10000n, regularDistributionAmountCents: 0n, regularAlipayAmountCents: 0n },
      { customerId: "customer-a", sessionKey: "early", variantKey: "B", amountCents: 20000n, specialTicketAmountCents: 0n, regularWechatAmountCents: 0n, regularDistributionAmountCents: 0n, regularAlipayAmountCents: 20000n },
    ]);
    const planFindMany = vi.fn().mockResolvedValue([
      { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "保守", sortOrder: 1 },
      { sessionKey: "early", sessionName: "早场", variantKey: "B", variantName: "激进", sortOrder: 1 },
    ]);
    const snapshot = await dailyCloseSnapshot({ purchase: { findMany }, dailyPlan: { findMany: planFindMany } } as never, "salesperson", new Date("2026-08-09T00:00:00.000Z"));

    expect(snapshot.purchaseCount).toBe(1);
    expect(snapshot.receivedAmountCents).toBe(30000n);
    expect(snapshot.regularSessionAmounts).toEqual([
      { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "A方案 · 保守", sortOrder: 1, amountCents: "10000" },
      { sessionKey: "early", sessionName: "早场", variantKey: "B", variantName: "B方案 · 激进", sortOrder: 1, amountCents: "20000" },
    ]);
  });

  it("returns every configured early and late variant with its own regular amount", () => {
    expect(buildRegularSessionAmounts(
      [
        { sessionKey: "early", variantKey: "A", amountCents: 15000n, specialTicketAmountCents: 5000n },
        { sessionKey: "early", variantKey: "B", amountCents: 20000n, specialTicketAmountCents: 0n },
        { sessionKey: "late", variantKey: "A", amountCents: 30000n, specialTicketAmountCents: 0n },
      ],
      [
        { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "保守", sortOrder: 1 },
        { sessionKey: "early", sessionName: "早场", variantKey: "B", variantName: "激进", sortOrder: 1 },
        { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "保守", sortOrder: 2 },
        { sessionKey: "late", sessionName: "晚场", variantKey: "B", variantName: "激进", sortOrder: 2 },
      ],
    )).toEqual([
      { sessionKey: "early", sessionName: "早场", variantKey: "A", variantName: "A方案 · 保守", sortOrder: 1, amountCents: "10000" },
      { sessionKey: "early", sessionName: "早场", variantKey: "B", variantName: "B方案 · 激进", sortOrder: 1, amountCents: "20000" },
      { sessionKey: "late", sessionName: "晚场", variantKey: "A", variantName: "A方案 · 保守", sortOrder: 2, amountCents: "30000" },
      { sessionKey: "late", sessionName: "晚场", variantKey: "B", variantName: "B方案 · 激进", sortOrder: 2, amountCents: "0" },
    ]);
  });

  it("keeps a confirmed close protected after an approved change", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const $executeRaw = vi.fn().mockResolvedValue(1);
    await markDailyCloseChanged({ $executeRaw, dailyClose: { updateMany } } as never, "salesperson", new Date("2026-08-09T00:00:00.000Z"));
    expect($executeRaw).toHaveBeenCalledOnce();
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "CONFIRMED",
        changedAfterConfirmation: true,
      }),
    }));
  });

  it("locks multiple salesperson dates in a stable order", async () => {
    const $executeRaw = vi.fn().mockResolvedValue(1);
    await lockDailyCloses({ $executeRaw } as never, [
      { salespersonId: "sales-b", businessDate: new Date("2026-08-10T00:00:00.000Z") },
      { salespersonId: "sales-a", businessDate: new Date("2026-08-09T00:00:00.000Z") },
      { salespersonId: "sales-a", businessDate: new Date("2026-08-09T00:00:00.000Z") },
    ]);
    expect($executeRaw).toHaveBeenCalledTimes(2);
  });
});
