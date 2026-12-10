import { jsonOk, readJsonObject, requireApiEmployee, requireString, withErrorHandling } from "@/lib/api";
import { clockIn } from "@/lib/attendance-service";

/** Clock in for the caller's own published shift. Identity comes from the session. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);
  const shiftId = requireString(body.shiftId, "Shift", { max: 100 });
  const note =
    typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null;
  const locationId =
    typeof body.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null;

  const record = await clockIn({ session, shiftId, note, locationId });

  return jsonOk(
    {
      attendanceId: record.id,
      shiftId: record.shift?.id ?? null,
      clockInAt: record.clockInAt,
      businessDate: record.businessDate,
      message: "Clock-in recorded. Your attendance session is open.",
    },
    201,
  );
});
