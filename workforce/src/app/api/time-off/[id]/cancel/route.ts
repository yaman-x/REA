import { ApiError, assert, assertExists, jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { TIME_OFF_EVENTS, TIME_OFF_STATUSES } from "@/lib/domain";

export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiEmployee();
    const { id } = await context.params;

    const existing = await prisma.timeOffRequest.findFirst({
      where: {
        id,
        employeeId: session.employee.id,
        organizationId: session.employee.organizationId,
      },
    });

    assertExists(existing, 404, "That request could not be found.", "not_found");
    assert(
      existing.status === TIME_OFF_STATUSES.PENDING,
      409,
      "Only pending requests can be cancelled.",
      "not_cancellable",
    );

    const updated = await prisma.$transaction(async (tx) => {
      // Conditional claim so two cancel requests cannot both write an event.
      const claimed = await tx.timeOffRequest.updateMany({
        where: {
          id: existing.id,
          employeeId: session.employee.id,
          organizationId: session.employee.organizationId,
          status: TIME_OFF_STATUSES.PENDING,
        },
        data: { status: TIME_OFF_STATUSES.CANCELLED },
      });
      if (claimed.count !== 1) {
        throw new ApiError(409, "This request was already cancelled or reviewed.", "not_cancellable");
      }
      await tx.timeOffRequestEvent.create({
        data: {
          requestId: existing.id,
          action: TIME_OFF_EVENTS.CANCELLED,
          actorName: `${session.employee.firstName} ${session.employee.lastName}`.trim(),
          actorRole: session.user.role,
        },
      });
      return tx.timeOffRequest.findUniqueOrThrow({ where: { id: existing.id } });
    });

    return jsonOk({ id: updated.id, status: updated.status });
  },
);
