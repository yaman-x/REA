import { jsonOk, readJsonObject, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { clockOut } from "@/lib/attendance-service";
import { computeAttendanceMetrics } from "@/lib/attendance";

/** Clock out of the caller's own open session. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);
  const note =
    typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null;

  const record = await clockOut({ session, note });
  const metrics = computeAttendanceMetrics({
    clockInAt: record.clockInAt,
    clockOutAt: record.clockOutAt,
    scheduledStartAt: record.scheduledStartAt,
    scheduledEndAt: record.scheduledEndAt,
    breaks: record.breaks.map((row) => ({
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      paid: row.breakType.paid,
    })),
    now: new Date(),
    policy: null,
  });

  return jsonOk({
    attendanceId: record.id,
    clockOutAt: record.clockOutAt,
    workedMinutes: metrics.workedMinutes,
    unpaidBreakMinutes: metrics.unpaidBreakMinutes,
    paidBreakMinutes: metrics.paidBreakMinutes,
    message: "Clock-out recorded. Your working time was calculated on the server.",
  });
});
