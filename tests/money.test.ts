import { describe, expect, it } from "vitest";
import { calculatePayoutCents, calculateSalesCommissionCents, centsToYuan, yuanToCents } from "../lib/money";

describe("money", () => {
  it("converts yuan without floating point drift", () => {
    expect(yuanToCents("100.01")).toBe(10001n);
    expect(centsToYuan(10001n)).toBe("100.01");
  });

  it("calculates the documented payout example", () => {
    expect(calculatePayoutCents(10000n, "1.74")).toBe(17400n);
  });

  it("rounds payouts to cents and rejects over-precision odds", () => {
    expect(calculatePayoutCents(12345n, "1.2345")).toBe(15240n);
    expect(() => calculatePayoutCents(100n, "1.23456")).toThrow("最多四位小数");
  });

  it("calculates sales commission as 0.5 yuan per 100 yuan", () => {
    expect(calculateSalesCommissionCents(10000n)).toBe(50n);
    expect(calculateSalesCommissionCents(300000n)).toBe(1500n);
  });
});
