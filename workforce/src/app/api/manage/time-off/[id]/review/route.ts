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
import {
  NOTIFICATION_TYPES,
  TIME_OFF_ACTIONS,
  TIME_OFF_EVENTS,
  TIME_OFF_REVIEW_NOTE_MAX,
  TIME_OFF_STATUSES,
} from "@/lib/domain";
import { createNotification, processNotificationQueue } from "@/lib/notifications";

/**
 * Manager approval/rejection of a time-off request.
 *
 * The request is resolved by `{ id, organizationId }`, so a manager can never
 * act on another tenant's request. The reviewer identity comes from the session,
 * never from the body. Status, reviewer, note, audit event and notification are
 * written in one transaction.
 */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const action = body.action;

    assert(
      action === TIME_OFF_ACTIONS.APPROVE || action === TIME_OFF_ACTIONS.REJECT,
      400,
      "Choose approve or reject.",
      "validation_failed",
    );

    const note =
      body.note == null || body.note === ""
        ? null
        : requireString(body.note, "Review note", { max: TIME_OFF_REVIEW_NOTE_MAX });

    const existing = await prisma.timeOffRequest.findFirst({
      where: { id, organizationId: session.employee.organizationId },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true } },
        type: { select: { name: true } },
      },
    });

    assertExists(existing, 404, "That request could not be found.", "not_found");
    assert(
      existing.status === TIME_OFF_STATUSES.PENDING,
      409,
      "This request has already been reviewed or cancelled.",
      "already_reviewed",
    );
    assert(
      existing.employeeId !== session.employee.id || session.user.role === "ADMIN",
      409,
      "You cannot review your own time-off request.",
      "self_review",
    );

    const approved = action === TIME_OFF_ACTIONS.APPROVE;
    const nextStatus = approved ? TIME_OFF_STATUSES.APPROVED : TIME_OFF_STATUSES.REJECTED;
    const reviewerName = `${session.employee.firstName} ${session.employee.lastName}`.trim();

    const updated = await prisma.$transaction(async (tx) => {
      // Claim the pending row conditionally. Two managers, or an approve and a
      // reject that arrive together, must not both write a decision.
      const claimed = await tx.timeOffRequest.updateMany({
        where: { id: existing.id, organizationId: session.employee.organizationId, status: TIME_OFF_STATUSES.PENDING },
        data: {
          status: nextStatus,
          reviewerId: session.user.id,
          reviewerName,
          reviewedAt: new Date(),
          reviewNote: note,
        },
      });
      if (claimed.count !== 1) {
        throw new ApiError(409, "This request has already been reviewed or cancelled.", "already_reviewed");
      }
      const row = await tx.timeOffRequest.findUniqueOrThrow({ where: { id: existing.id } });
      await tx.timeOffRequestEvent.create({
        data: {
          requestId: existing.id,
          action: approved ? TIME_OFF_EVENTS.APPROVED : TIME_OFF_EVENTS.REJECTED,
          actorName: reviewerName,
          actorRole: session.user.role,
          note,
        },
      });
      await createNotification(tx, {
        organizationId: session.employee.organizationId,
        employeeId: existing.employeeId,
        type: approved ? NOTIFICATION_TYPES.TIME_OFF_APPROVED : NOTIFICATION_TYPES.TIME_OFF_REJECTED,
        title: approved ? "Time off approved" : "Time off request rejected",
        body: `${existing.type.name} ${existing.startDate}${
          existing.startDate === existing.endDate ? "" : ` – ${existing.endDate}`
        } was ${approved ? "approved" : "rejected"} by ${reviewerName}.${note ? ` Note: ${note}` : ""}`,
        href: "/app/time-off",
        relatedEntityType: "TIME_OFF",
        relatedEntityId: existing.id,
        version: approved ? "approved" : "rejected",
      });
      return row;
    });

    await processNotificationQueue({ limit: 20 });

    return jsonOk({
      id: updated.id,
      status: updated.status,
      reviewNote: updated.reviewNote,
      reviewerName: updated.reviewerName,
      reviewedAt: updated.reviewedAt,
      message: approved ? "Request approved. The employee has been notified." : "Request rejected. The employee has been notified.",
    });
  },
);

