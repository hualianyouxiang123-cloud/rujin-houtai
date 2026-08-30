import type { NextRequest } from "next/server";
import { withAuth, ok } from "@/lib/api";

export async function GET(request: NextRequest) {
  return withAuth(request, async (user) => ok(user));
}
