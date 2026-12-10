import { assert, jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { getAttendancePolicy } from "@/lib/attendance-service";
import { prisma } from "@/lib/db";
import { ATTENDANCE_VERIFICATION_MODES } from "@/lib/domain";

const MINUTE_FIELDS = [
  "earlyClockInMinutes",
  "graceMinutes",
  "earlyDepartureGraceMinutes",
  "missedClockInMinutes",
  "missingClockOutMinutes",
  "absenceAfterMinutes",
] as const;

/**
 * Update the organization's attendance rules. Every value is configurable; no
 * early clock-in window or grace period is hardcoded in the application.
 */
export const PATCH = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const organizationId = session.employee.organizationId;
  const body = await readJsonObject(request);

  const data: Record<string, number | string> = {};

  for (const field of MINUTE_FIELDS) {
    if (!(field in body)) continue;
    const value = Number(body[field]);
    assert(
      Number.isInteger(value) && value >= 0 && value <= 1440,
      400,
      `${field} must be a whole number of minutes between 0 and 1440.`,
      "validation_failed",
    );
    data[field] = value;
  }

  if ("verificationMode" in body) {
    assert(
      body.verificationMode === ATTENDANCE_VERIFICATION_MODES.NONE ||
        body.verificationMode === ATTENDANCE_VERIFICATION_MODES.LOCATION,
      400,
      "Choose a valid clock-in verification mode.",
      "validation_failed",
    );
    data.verificationMode = body.verificationMode as string;
  }

  assert(Object.keys(data).length > 0, 400, "No supported changes were provided.", "validation_failed");

  await getAttendancePolicy(organizationId);
  const policy = await prisma.attendancePolicy.update({ where: { organizationId }, data });

  return jsonOk({
    policy,
    message: "Attendance rules updated. New clock actions use these rules immediately.",
  });
});
