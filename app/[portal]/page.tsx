import { notFound } from "next/navigation";
import { PortalClient } from "@/components/portal-client";
import { prisma } from "@/lib/prisma";
import { validatePortalSlug } from "@/lib/portal";

export default async function SalesPortalPage({ params }: { params: Promise<{ portal: string }> }) {
  const { portal } = await params;
  if (portal === "admin" || validatePortalSlug(portal)) notFound();
  const salesperson = await prisma.user.findFirst({
    where: { role: "SALESPERSON", active: true, portalSlug: portal },
    select: { id: true },
  });
  if (!salesperson) notFound();
  return <PortalClient portal={portal} />;
}
