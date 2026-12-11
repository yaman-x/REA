import { NextResponse } from "next/server";

import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Liveness + database readiness. It runs a real query, so a pooler that refuses
 * connections or a database that is down returns 503, not a static 200.
 * No authentication and no tenant data are involved.
 */
export async function GET(): Promise<NextResponse> {
  const started = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      { status: "ok", db: "up", checkedInMs: Math.round(performance.now() - started) },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { status: "error", db: "down" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
