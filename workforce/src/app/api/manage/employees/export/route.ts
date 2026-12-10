import { NextResponse } from "next/server";

import { requireApiManager, withErrorHandling } from "@/lib/api";
import { employeeCsv } from "@/lib/employee-service";

/** CSV export of the caller's organization only. */
export const GET = withErrorHandling(async () => {
  const session = await requireApiManager();
  const { csv, rows } = await employeeCsv(session.employee.organizationId);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="employees-${new Date().toISOString().slice(0, 10)}.csv"`,
      "X-Row-Count": String(rows),
      "Cache-Control": "no-store",
    },
  });
});
