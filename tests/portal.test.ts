import { describe, expect, it } from "vitest";
import { portalForRole, validatePortalSlug } from "../lib/portal";

describe("portal isolation", () => {
  it("accepts pinyin sales slugs and rejects reserved routes", () => {
    expect(validatePortalSlug("zhangsan")).toBeNull();
    expect(validatePortalSlug("li-si2")).toBeNull();
    expect(validatePortalSlug("admin")).toContain("保留");
    expect(validatePortalSlug("张三")).not.toBeNull();
  });

  it("pins administrators and sales to different portals", () => {
    expect(portalForRole("SUPER_ADMIN", null)).toBe("admin");
    expect(portalForRole("ADMIN", null)).toBe("admin");
    expect(portalForRole("SALESPERSON", "zhangsan")).toBe("zhangsan");
  });
});
