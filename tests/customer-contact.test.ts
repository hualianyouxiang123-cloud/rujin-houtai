import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildContactConflict,
  contactLockKeys,
  type ContactMatchRecord,
} from "../lib/customer-contact";

function match(overrides: Partial<ContactMatchRecord> = {}): ContactMatchRecord {
  return {
    id: "customer-1",
    name: "原昵称",
    remarkName: "客户甲",
    status: "ACTIVE",
    archivedAt: null,
    phoneHash: "phone-a",
    wechatHash: "wechat-a",
    salesperson: { displayName: "销售甲" },
    group: { name: "一群" },
    ...overrides,
  };
}

describe("customer contact reuse", () => {
  it("returns active customer ownership for a phone duplicate", () => {
    const conflict = buildContactConflict(
      [match()],
      { phoneHash: "phone-a", wechatHash: null },
    );

    expect(conflict).toMatchObject({
      code: "ACTIVE_CONTACT_DUPLICATE",
      matches: [{
        name: "客户甲",
        salespersonName: "销售甲",
        groupName: "一群",
        matchedFields: ["PHONE"],
      }],
    });
  });

  it("returns cross-salesperson and cross-group ownership for a wechat duplicate", () => {
    const conflict = buildContactConflict(
      [match({
        id: "customer-2",
        salesperson: { displayName: "销售乙" },
        group: { name: "二群" },
      })],
      { phoneHash: null, wechatHash: "wechat-a" },
    );

    expect(conflict?.matches[0]).toEqual(expect.objectContaining({
      salespersonName: "销售乙",
      groupName: "二群",
      matchedFields: ["WECHAT"],
    }));
  });

  it("requires confirmation for an archived customer and allows an explicit retry", () => {
    const archived = match({
      status: "ARCHIVED",
      archivedAt: new Date("2026-08-20T12:00:00.000Z"),
    });
    const hashes = { phoneHash: "phone-a", wechatHash: "wechat-a" };

    expect(buildContactConflict([archived], hashes)).toMatchObject({
      code: "ARCHIVED_CONTACT_DUPLICATE",
      matches: [{ matchedFields: ["PHONE", "WECHAT"] }],
    });
    expect(buildContactConflict([archived], hashes, true)).toBeNull();
  });

  it("never lets archived confirmation override an active duplicate", () => {
    const archived = match({ id: "archived", status: "ARCHIVED" });
    const active = match({
      id: "active",
      salesperson: { displayName: "销售乙" },
      group: { name: "二群" },
    });

    expect(buildContactConflict(
      [archived, active],
      { phoneHash: "phone-a", wechatHash: null },
      true,
    )?.code).toBe("ACTIVE_CONTACT_DUPLICATE");
  });

  it("uses stable field-specific lock keys for concurrent requests", () => {
    const first = contactLockKeys({ phoneHash: "same-phone", wechatHash: "same-wechat" });
    const second = contactLockKeys({ phoneHash: "same-phone", wechatHash: "same-wechat" });

    expect(first).toEqual(second);
    expect(first).toEqual([
      "customer-contact:phone:same-phone",
      "customer-contact:wechat:same-wechat",
    ]);
  });

  it("keeps archived reuse while enforcing database uniqueness for active contacts", () => {
    const sql = readFileSync(join(
      process.cwd(),
      "prisma/migrations/20260821090000_customer_active_contact_unique/migration.sql",
    ), "utf8");

    expect(sql.match(/CREATE UNIQUE INDEX/g)).toHaveLength(2);
    expect(sql).toContain('"status" <> \'ARCHIVED\'');
    expect(sql).toContain('"deletedAt" IS NULL');
  });
});
