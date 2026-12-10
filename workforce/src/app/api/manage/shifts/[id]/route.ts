import { assert, jsonOk, readJsonObject, requireApiManager, requireString, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { updateShift } from "@/lib/schedule-service";

/** One shift for the schedule builder. */
export const GET = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const shift = await prisma.shift.findFirst({
      where: { id, organizationId: session.employee.organizationId },
      select: {
        id: true,
        employeeId: true,
        scheduleId: true,
        businessDate: true,
        startAt: true,
        endAt: true,
        breakMinutes: true,
        status: true,
        revision: true,
        timezone: true,
        managerNotes: true,
        employeeNote: true,
        availabilityStatus: true,
        availabilityNote: true,
        publishedAt: true,
        location: { select: { id: true, name: true, timezone: true } },
        position: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });
    return jsonOk(shift);
  },
);

/**
 * Edit a shift. Send `expectedRevision` to make the write conditional; a stale
 * revision returns 409 instead of overwriting the other manager's change.
 */
export const PATCH = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const noteMax = 500;

    const patch: Parameters<typeof updateShift>[0]["patch"] = {};
    if (body.startAt !== undefined) patch.startAt = new Date(String(body.startAt));
    if (body.endAt !== undefined) patch.endAt = new Date(String(body.endAt));
    if (patch.startAt) assert(!Number.isNaN(patch.startAt.getTime()), 400, "startAt must be an ISO date-time.", "validation_failed");
    if (patch.endAt) assert(!Number.isNaN(patch.endAt.getTime()), 400, "endAt must be an ISO date-time.", "validation_failed");
    if (body.breakMinutes !== undefined) patch.breakMinutes = Number(body.breakMinutes);
    if (body.departmentId !== undefined) {
      patch.departmentId =
        typeof body.departmentId === "string" && body.departmentId ? body.departmentId : null;
    }
    if (body.positionId !== undefined) {
      patch.positionId =
        typeof body.positionId === "string" && body.positionId ? body.positionId : null;
    }
    if (body.managerNotes !== undefined) {
      patch.managerNotes =
        typeof body.managerNotes === "string" && body.managerNotes.trim()
          ? requireString(body.managerNotes, "Manager note", { max: noteMax })
          : null;
    }
    if (body.employeeNote !== undefined) {
      patch.employeeNote =
        typeof body.employeeNote === "string" && body.employeeNote.trim()
          ? requireString(body.employeeNote, "Employee note", { max: noteMax })
          : null;
    }
    if (body.override === true) {
      patch.override = {
        note: body.note == null || body.note === "" ? "" : requireString(body.note, "Override note", { max: noteMax }),
      };
    }

    const expectedRevision =
      body.expectedRevision == null ? undefined : Number(body.expectedRevision);
    assert(
      expectedRevision === undefined || Number.isInteger(expectedRevision),
      400,
      "expectedRevision must be a whole number.",
      "validation_failed",
    );

    const shift = await updateShift({
      organizationId: session.employee.organizationId,
      organizationTimezone: session.organizationTimezone,
      shiftId: id,
      expectedRevision,
      patch,
    });

    return jsonOk({ ...shift, message: "Shift updated." });
  },
);
