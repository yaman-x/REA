import {
  ApiError,
  assert,
  assertExists,
  jsonOk,
  readJsonObject,
  requireApiManager,
  requireString,
  withErrorHandling,
} from "@/lib/api";
import { prisma } from "@/lib/db";
import { getSchedulingPolicy } from "@/lib/queries";
import { decideShiftAssignment, evaluateShiftAvailability } from "@/lib/scheduling";

const NOTE_MAX = 500;

/**
 * Validate (or re-validate) a shift assignment against the employee's
 * availability and approved time off.
 *
 * The scheduler never trusts a client-supplied employee or organization: the
 * shift, its employee and the organization policy are resolved from the
 * database and the session. A blocked attempt is still recorded on the shift so
 * managers can see it in the staffing view.
 */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);

    const organizationId = session.employee.organizationId;
    const shift = await prisma.shift.findFirst({
      where: { id, organizationId },
      include: {
        employee: {
          select: {
            id: true,
            displayTimezone: true,
            primaryLocation: { select: { timezone: true } },
            availability: true,
            availabilityExceptions: true,
            timeOffRequests: {
              where: { status: "APPROVED" },
              include: { type: { select: { name: true } } },
            },
          },
        },
      },
    });

    assertExists(shift, 404, "That shift could not be found.", "not_found");

    const timeZone =
      shift.employee.displayTimezone ??
      shift.employee.primaryLocation?.timezone ??
      session.organizationTimezone;

    const timeOff = shift.employee.timeOffRequests
      .filter((request) => request.startDate <= shift.businessDate && request.endDate >= shift.businessDate)
      .map((request) => ({ startDate: request.startDate, endDate: request.endDate, typeName: request.type.name }));

    const overrideRequested = body.override === true;
    let overrideNote: string | null = null;
    if (overrideRequested) {
      overrideNote =
        body.note == null || body.note === ""
          ? null
          : requireString(body.note, "Override note", { max: NOTE_MAX });
    } else {
      assert(body.note == null || body.note === "", 400, "Add an override before sending a note.", "validation_failed");
    }

    const policy = await getSchedulingPolicy(organizationId);
    const evaluation = evaluateShiftAvailability({
      shift,
      timeZone,
      weekly: shift.employee.availability,
      exceptions: shift.employee.availabilityExceptions,
      approvedTimeOff: timeOff,
      timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
    });

    const decision = decideShiftAssignment({
      evaluation,
      policy,
      override: overrideRequested ? { note: overrideNote } : null,
    });

    const overrideApplied = decision.overrideApplied;
    await prisma.shift.update({
      where: { id: shift.id },
      data: {
        availabilityStatus: decision.status,
        availabilityNote: overrideApplied ? overrideNote : null,
        availabilityCheckedAt: new Date(),
      },
    });

    if (!decision.allowed) {
      throw new ApiError(
        409,
        "This shift conflicts with the employee's availability. Add an override note to assign it anyway.",
        "availability_conflict",
        undefined,
        { conflicts: decision.conflicts, mode: decision.mode },
      );
    }

    return jsonOk({
      shiftId: shift.id,
      status: decision.status,
      allowed: true,
      overrideApplied,
      conflicts: decision.conflicts,
      mode: decision.mode,
      message:
        decision.status === "CONFLICT"
          ? "Assignment saved with an availability warning."
          : decision.status === "OVERRIDDEN"
            ? "Assignment saved with a manager override."
            : "Assignment is compatible with the employee's availability.",
    });
  },
);
