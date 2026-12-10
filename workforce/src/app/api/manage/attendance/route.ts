import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { getManagerAttendanceBoard } from "@/lib/attendance-service";

/** Live attendance board for the manager's own organization. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const filters = {
    date: url.searchParams.get("date") ?? undefined,
    locationId: url.searchParams.get("locationId") ?? undefined,
    departmentId: url.searchParams.get("departmentId") ?? undefined,
    employeeId: url.searchParams.get("employeeId") ?? undefined,
    positionId: url.searchParams.get("positionId") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
  };
  const board = await getManagerAttendanceBoard(session, filters);
  return jsonOk({
    date: board.date,
    summary: board.summary,
    policy: board.policy,
    rows: board.rows.map((row) => ({
      key: row.key,
      employee: row.employee,
      shift: row.shift,
      record: row.record,
      status: row.status,
      exceptions: row.exceptions,
      metrics: row.metrics,
      activeBreak: row.activeBreak,
      pendingCorrectionId: row.pendingCorrectionId,
      approvedTimeOff: row.approvedTimeOff,
    })),
    options: board.options,
  });
});
