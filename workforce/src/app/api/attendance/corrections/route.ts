import {
  assert,
  jsonOk,
  readJsonObject,
  requireApiEmployee,
  requireString,
  withErrorHandling,
} from "@/lib/api";
import { getEmployeeAttendancePageData, submitCorrection } from "@/lib/attendance-service";
import { CORRECTION_FIELDS, CORRECTION_REASONS } from "@/lib/domain";

/** The caller's own attendance history and open session. */
export const GET = withErrorHandling(async () => {
  const session = await requireApiEmployee();
  const data = await getEmployeeAttendancePageData(session);
  return jsonOk({
    open: data.openRecord
      ? {
          attendanceId: data.openRecord.id,
          clockInAt: data.openRecord.clockInAt,
          businessDate: data.openRecord.businessDate,
          status: data.openStatus,
          workedMinutes: data.openMetrics?.workedMinutes ?? 0,
          activeBreak:
            data.openRecord.breaks.find((row) => row.endedAt == null) ?? null,
        }
      : null,
    summary: data.summary,
    history: data.history.map((row) => ({
      attendanceId: row.record.id,
      businessDate: row.record.businessDate,
      clockInAt: row.record.clockInAt,
      clockOutAt: row.record.clockOutAt,
      status: row.status,
      workedMinutes: row.metrics.workedMinutes,
      unpaidBreakMinutes: row.metrics.unpaidBreakMinutes,
      paidBreakMinutes: row.metrics.paidBreakMinutes,
      lateMinutes: row.metrics.lateMinutes,
      earlyDepartureMinutes: row.metrics.earlyDepartureMinutes,
      exceptions: row.exceptions,
    })),
    pendingCorrections: data.pendingCorrections.length,
  });
});

const VALID_FIELDS = new Set<string>(Object.values(CORRECTION_FIELDS));
const VALID_REASONS = new Set<string>(Object.values(CORRECTION_REASONS));

/** Submit a correction for one of the caller's own attendance records. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);

  const attendanceId = requireString(body.attendanceId, "Attendance record", { max: 100 });
  const field = requireString(body.field, "Field", { max: 40 });
  assert(VALID_FIELDS.has(field), 400, "Choose a valid punch to correct.", "validation_failed");

  const reason = requireString(body.reason, "Reason", { max: 40 });
  assert(VALID_REASONS.has(reason), 400, "Choose a valid reason.", "validation_failed");

  const rawValue = requireString(body.proposedValue, "Corrected time", { max: 60 });
  const proposedValue = new Date(rawValue);
  assert(
    !Number.isNaN(proposedValue.getTime()),
    400,
    "Enter a valid corrected date and time.",
    "validation_failed",
  );

  const explanation =
    typeof body.explanation === "string" && body.explanation.trim()
      ? body.explanation.trim().slice(0, 500)
      : null;
  const breakId = typeof body.breakId === "string" && body.breakId ? body.breakId : null;
  const breakTypeId = typeof body.breakTypeId === "string" && body.breakTypeId ? body.breakTypeId : null;

  const correction = await submitCorrection({
    session,
    attendanceId,
    field,
    proposedValue,
    reason,
    explanation,
    breakId,
    breakTypeId,
  });

  return jsonOk(
    {
      correctionId: correction.id,
      status: correction.status,
      message: "Correction submitted. A manager will review it before the record changes.",
    },
    201,
  );
});
