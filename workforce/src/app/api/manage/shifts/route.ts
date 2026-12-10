import { assert, jsonOk, readJsonObject, requireApiManager, requireString, withErrorHandling } from "@/lib/api";
import { listScheduleShifts, createShift } from "@/lib/schedule-service";
import { prisma } from "@/lib/db";

/** Shifts in one manager-visible schedule. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const scheduleId = requireString(url.searchParams.get("scheduleId"), "Schedule", { max: 100 });
  const schedule = await listScheduleShifts({
    organizationId: session.employee.organizationId,
    scheduleId,
  });
  return jsonOk(schedule);
});

/** Create one shift. Availability and double-booking rules are enforced. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  const scheduleId = requireString(body.scheduleId, "Schedule", { max: 100 });
  const employeeId = requireString(body.employeeId, "Employee", { max: 100 });

  const startAt = body.startAt instanceof Date ? body.startAt : new Date(String(body.startAt ?? ""));
  const endAt = body.endAt instanceof Date ? body.endAt : new Date(String(body.endAt ?? ""));
  assert(!Number.isNaN(startAt.getTime()) && !Number.isNaN(endAt.getTime()), 400, "startAt and endAt must be ISO date-times.", "validation_failed");

  const breakMinutes = body.breakMinutes == null ? 0 : Number(body.breakMinutes);
  const noteMax = 500;
  const managerNotes =
    typeof body.managerNotes === "string" && body.managerNotes.trim()
      ? requireString(body.managerNotes, "Manager note", { max: noteMax })
      : null;
  const employeeNote =
    typeof body.employeeNote === "string" && body.employeeNote.trim()
      ? requireString(body.employeeNote, "Employee note", { max: noteMax })
      : null;

  let override: { note: string | null } | null = null;
  if (body.override === true) {
    const note = body.note == null || body.note === "" ? "" : requireString(body.note, "Override note", { max: noteMax });
    override = { note };
  } else {
    assert(body.note == null || body.note === "", 400, "Add an override before sending a note.", "validation_failed");
  }

  const shift = await createShift({
    organizationId: session.employee.organizationId,
    organizationTimezone: session.organizationTimezone,
    scheduleId,
    employeeId,
    startAt,
    endAt,
    breakMinutes,
    departmentId: typeof body.departmentId === "string" && body.departmentId ? body.departmentId : null,
    positionId: typeof body.positionId === "string" && body.positionId ? body.positionId : null,
    managerNotes,
    employeeNote,
    override,
  });

  const employee = await prisma.employee.findUnique({
    where: { id: shift.employeeId },
    select: { firstName: true, lastName: true },
  });

  return jsonOk(
    {
      ...shift,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : null,
      message: "Shift created.",
    },
    201,
  );
});

