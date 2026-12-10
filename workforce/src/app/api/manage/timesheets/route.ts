import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { getManagerTimesheets } from "@/lib/timesheet-service";

/** Manager queue: one pay period at a time, optional employee and status filters. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const data = await getManagerTimesheets(session, {
    payPeriodId: url.searchParams.get("payPeriodId") ?? undefined,
    employeeId: url.searchParams.get("employeeId") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
  });
  return jsonOk({
    periods: data.periods.map((period) => ({
      id: period.id,
      startDate: period.startDate,
      endDate: period.endDate,
      status: period.status,
    })),
    selectedPeriod: data.selectedPeriod,
    employees: data.employees,
    summary: data.summary,
    entries: data.entries.map((entry) => ({
      id: entry.id,
      employeeId: entry.employeeId,
      employeeName: `${entry.employee.firstName} ${entry.employee.lastName}`,
      employeeCode: entry.employee.employeeCode,
      businessDate: entry.businessDate,
      regularMinutes: entry.regularMinutes,
      overtimeMinutes: entry.overtimeMinutes,
      breakMinutesDeducted: entry.breakMinutesDeducted,
      status: entry.status,
      missingPunchFlag: entry.missingPunchFlag,
      longGapFlag: entry.longGapFlag,
      employeeFlagNote: entry.employeeFlagNote,
      calculationVersion: entry.calculationVersion,
    })),
  });
});
