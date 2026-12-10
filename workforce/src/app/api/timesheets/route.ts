import { jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { getEmployeeTimesheets } from "@/lib/timesheet-service";

/** The caller's own timesheets, grouped by pay period. */
export const GET = withErrorHandling(async () => {
  const session = await requireApiEmployee();
  const data = await getEmployeeTimesheets(session);
  return jsonOk({
    periods: data.periods.map((period) => ({
      id: period.id,
      startDate: period.startDate,
      endDate: period.endDate,
      status: period.status,
      totals: period.totals,
      entries: period.entries.map((entry) => ({
        id: entry.id,
        businessDate: entry.businessDate,
        regularMinutes: entry.regularMinutes,
        overtimeMinutes: entry.overtimeMinutes,
        breakMinutesDeducted: entry.breakMinutesDeducted,
        status: entry.status,
        missingPunchFlag: entry.missingPunchFlag,
        employeeFlagNote: entry.employeeFlagNote,
        rejectionReason: entry.rejectionReason,
      })),
    })),
  });
});
