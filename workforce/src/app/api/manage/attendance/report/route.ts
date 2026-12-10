import { NextResponse } from "next/server";

import { assert, jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { defaultReportRange, getAttendanceReport } from "@/lib/attendance-service";
import { ATTENDANCE_STATUS_LABELS } from "@/lib/domain";
import { formatTime, isISODate } from "@/lib/time";

function csvCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Attendance report for a business-date range, JSON or CSV. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const fallback = defaultReportRange(session.today);
  const from = url.searchParams.get("from") ?? fallback.from;
  const to = url.searchParams.get("to") ?? fallback.to;
  assert(isISODate(from) && isISODate(to), 400, "Choose a valid date range.", "validation_failed");
  assert(from <= to, 400, "The start date must be before the end date.", "validation_failed");

  const filters = {
    from,
    to,
    locationId: url.searchParams.get("locationId") ?? undefined,
    departmentId: url.searchParams.get("departmentId") ?? undefined,
    employeeId: url.searchParams.get("employeeId") ?? undefined,
    positionId: url.searchParams.get("positionId") ?? undefined,
  };

  const report = await getAttendanceReport(session, filters);

  if (url.searchParams.get("format") === "csv") {
    const header = [
      "Date",
      "Employee",
      "Employee code",
      "Location",
      "Department",
      "Scheduled start",
      "Scheduled end",
      "Clock in",
      "Clock out",
      "Status",
      "Worked minutes",
      "Unpaid break minutes",
      "Paid break minutes",
      "Scheduled minutes",
      "Difference minutes",
    ];
    const lines = [header.join(",")];
    for (const row of report.rows) {
      lines.push(
        [
          row.date,
          row.employeeName,
          row.employeeCode,
          row.locationName,
          row.departmentName,
          row.scheduledStartAt ? formatTime(row.scheduledStartAt, session.organizationTimezone) : "",
          row.scheduledEndAt ? formatTime(row.scheduledEndAt, session.organizationTimezone) : "",
          row.clockInAt ? formatTime(row.clockInAt, session.organizationTimezone) : "",
          row.clockOutAt ? formatTime(row.clockOutAt, session.organizationTimezone) : "",
          ATTENDANCE_STATUS_LABELS[row.status] ?? row.status,
          row.workedMinutes,
          row.unpaidBreakMinutes,
          row.paidBreakMinutes,
          row.scheduledMinutes ?? "",
          row.differenceMinutes ?? "",
        ]
          .map(csvCell)
          .join(","),
      );
    }
    return new NextResponse(lines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="attendance-${from}-to-${to}.csv"`,
      },
    });
  }

  return jsonOk(report);
});
