import { prisma } from "@/lib/prisma";
import { validatePortalSlug } from "@/lib/portal";

export async function GET(_: Request, context: { params: Promise<{ portal: string }> }) {
  const { portal } = await context.params;
  if (portal !== "admin") {
    if (validatePortalSlug(portal)) return new Response("Not found", { status: 404 });
    const salesperson = await prisma.user.findFirst({
      where: { role: "SALESPERSON", active: true, portalSlug: portal },
      select: { id: true },
    });
    if (!salesperson) return new Response("Not found", { status: 404 });
  }
  const label = portal === "admin" ? "管理端" : portal;
  return Response.json(
    {
      id: `/${portal}`,
      name: `入金后台 · ${label}`,
      short_name: `入金管理-${label}`,
      start_url: `/${portal}`,
      scope: "/",
      display: "standalone",
      background_color: "#f5f7fb",
      theme_color: "#101827",
      icons: [
        { src: "/deposit-console.svg?v=1", sizes: "any", type: "image/svg+xml", purpose: "any maskable" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" } },
  );
}
