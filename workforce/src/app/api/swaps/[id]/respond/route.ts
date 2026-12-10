import {
  ApiError,
  assert,
  assertExists,
  jsonOk,
  readJsonObject,
  requireApiEmployee,
  withErrorHandling,
} from "@/lib/api";
import { prisma } from "@/lib/db";
import { NOTIFICATION_TYPES, SWAP_EVENTS, SWAP_STATUSES } from "@/lib/domain";
import { createNotification, processNotificationQueue } from "@/lib/notifications";
import { loadSwapRequestRecord, validateSwapRequest } from "@/lib/swap-service";

/**
 * Accept or decline an inbound request. Accepting claims the request and runs
 * the full scheduling validation before the status becomes ACCEPTED. An open
 * give-away is claimed by the first eligible colleague.
 */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiEmployee();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const action = body.action;
    assert(action === "accept" || action === "decline", 400, "Choose accept or decline.", "validation_failed");

    const organizationId = session.employee.organizationId;
    const existing = await prisma.shiftSwapRequest.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        status: true,
        requestType: true,
        requesterEmployeeId: true,
        replacementEmployeeId: true,
        shiftId: true,
      },
    });
    assertExists(existing, 404, "That swap request could not be found.", "not_found");
    assert(
      existing.requesterEmployeeId !== session.employee.id,
      409,
      "You cannot respond to your own request.",
      "self_response",
    );
    assert(
      existing.replacementEmployeeId == null ||
        existing.replacementEmployeeId === session.employee.id,
      404,
      "That swap request is addressed to another employee.",
      "not_found",
    );
    assert(
      existing.status === SWAP_STATUSES.PENDING,
      409,
      "This request has already been handled.",
      "already_handled",
    );

    if (action === "decline") {
      assert(
        existing.replacementEmployeeId === session.employee.id,
        400,
        "Open offers are claimed or left alone; only a direct request can be declined.",
        "validation_failed",
      );
    }

    const actorName = `${session.employee.firstName} ${session.employee.lastName}`.trim();

    const result = await prisma.$transaction(
      async (tx) => {
        if (action === "accept") {
          const claimed = await tx.shiftSwapRequest.updateMany({
            where: {
              id: existing.id,
              organizationId,
              status: SWAP_STATUSES.PENDING,
              ...(existing.replacementEmployeeId
                ? { replacementEmployeeId: session.employee.id }
                : { replacementEmployeeId: null }),
            },
            data: {
              replacementEmployeeId: session.employee.id,
              status: SWAP_STATUSES.ACCEPTED,
              respondedAt: new Date(),
            },
          });
          if (claimed.count !== 1) {
            throw new ApiError(409, "Another employee already claimed this request.", "already_handled");
          }

          const full = await loadSwapRequestRecord(tx, existing.id, organizationId);
          assertExists(full, 404, "That swap request could not be found.", "not_found");
          const validation = await validateSwapRequest(tx, full, session.organizationTimezone);
          if (validation.status !== "VALID") {
            throw new ApiError(
              409,
              "You cannot take this shift. Review the scheduling conflicts below.",
              "swap_invalid",
              undefined,
              {
                conflicts: [...validation.offeredConflicts, ...validation.exchangeConflicts],
                offeredConflicts: validation.offeredConflicts,
                exchangeConflicts: validation.exchangeConflicts,
              },
            );
          }

          await tx.shiftSwapEvent.create({
            data: {
              requestId: existing.id,
              action: SWAP_EVENTS.ACCEPTED,
              actorName,
              actorRole: session.user.role,
            },
          });

          await createNotification(tx, {
            organizationId,
            employeeId: existing.requesterEmployeeId,
            type: NOTIFICATION_TYPES.SWAP_UPDATE,
            title: "Swap request accepted",
            body: `${actorName} accepted. A manager must approve the change before the schedule updates.`,
            href: "/app/swaps",
            relatedEntityType: "SWAP",
            relatedEntityId: existing.id,
            version: "accepted",
          });

          return {
            id: existing.id,
            status: SWAP_STATUSES.ACCEPTED,
            message: "Accepted. A manager must approve before the schedule changes.",
          };
        }

        const declined = await tx.shiftSwapRequest.updateMany({
          where: {
            id: existing.id,
            organizationId,
            status: SWAP_STATUSES.PENDING,
            replacementEmployeeId: session.employee.id,
          },
          data: { status: SWAP_STATUSES.REJECTED, respondedAt: new Date() },
        });
        if (declined.count !== 1) {
          throw new ApiError(409, "This request has already been handled.", "already_handled");
        }

        await tx.shiftSwapEvent.create({
          data: {
            requestId: existing.id,
            action: SWAP_EVENTS.DECLINED,
            actorName,
            actorRole: session.user.role,
          },
        });

        await createNotification(tx, {
          organizationId,
          employeeId: existing.requesterEmployeeId,
          type: NOTIFICATION_TYPES.SWAP_UPDATE,
          title: "Swap request declined",
          body: `${actorName} declined your swap request.`,
          href: "/app/swaps",
          relatedEntityType: "SWAP",
          relatedEntityId: existing.id,
          version: "declined",
        });

        return {
          id: existing.id,
          status: SWAP_STATUSES.REJECTED,
          message: "Declined. The requester has been notified.",
        };
      },
      { timeout: 20_000 },
    );

    await processNotificationQueue({ limit: 20 });
    return jsonOk(result);
  },
);
