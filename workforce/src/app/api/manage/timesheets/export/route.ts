import { NextResponse } from "next/server";

import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { exportApprovedCsv } from "@/lib/timesheet-service";

/** Approved rows only. The column set is fixed in TIMESHEET_CSV_COLUMNS. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const payPeriodId = url.searchParams.get("payPeriodId") ?? "";
  const result = await exportApprovedCsv(session, payPeriodId);

  if (url.searchParams.get("format") === "json") {
    return jsonOk({ filename: result.filename, rows: result.rows, csv: result.csv });
  }

  return new NextResponse(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
});
