export const RESERVED_PORTALS = new Set([
  "admin",
  "api",
  "login",
  "manifest.webmanifest",
  "offline",
  "_next",
  "favicon.ico",
  "sw.js",
]);

export const PORTAL_SLUG_PATTERN = /^[a-z][a-z0-9-]{2,31}$/;

export type PortalRole = "SUPER_ADMIN" | "ADMIN" | "SALES_ADMIN" | "READONLY_ADMIN" | "SALESPERSON";

export function validatePortalSlug(slug: string): string | null {
  if (!PORTAL_SLUG_PATTERN.test(slug)) {
    return "后缀需为3到32位小写字母、数字或短横线，并以字母开头";
  }
  if (RESERVED_PORTALS.has(slug)) return "该后缀为系统保留地址";
  return null;
}

export function portalForRole(role: PortalRole, slug: string | null) {
  return role === "SALESPERSON" ? slug : "admin";
}
