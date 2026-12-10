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
import { NOTIFICATION_TYPES, SWAP_EVENTS, SWAP_STATUSES } from "@/lib/domain";
import { createNotification, processNotificationQueue } from "@/lib/notifications";
import { approveSwapInTransaction, summarizeShift } from "@/lib/swap-service";

const NOTE_MAX = 500;

/**
 * Manager decision. Approval revalidates every rule and moves the shift in the
 * same transaction. A failed validation rolls the whole decision back.
 */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const action = body.action;
    assert(action === "approve" || action === "reject", 400, "Choose approve or reject.", "validation_failed");

    const note =
      body.note == null || body.note === ""
        ? null
        : requireString(body.note, "Decision note", { max: NOTE_MAX });

    const organizationId = session.employee.organizationId;
    const reviewerName = `${session.employee.firstName} ${session.employee.lastName}`.trim();

    if (action === "approve") {
      const result = await prisma.$transaction(
        (tx) =>
          approveSwapInTransaction(tx, {
            requestId: id,
            organizationId,
            organizationTimezone: session.organizationTimezone,
            reviewerId: session.user.id,
            reviewerEmployeeId: session.employee.id,
            reviewerName,
            reviewerRole: session.user.role,
            note,
          }),
        { timeout: 20_000 },
      );
      await processNotificationQueue({ limit: 20 });
      return jsonOk(result);
    }

    const existing = await prisma.shiftSwapRequest.findFirst({
      where: { id, organizationId },
      include: {
        shift: {
          select: {
            id: true,
            businessDate: true,
            startAt: true,
            endAt: true,
            breakMinutes: true,
            location: { select: { name: true } },
          },
        },
        replacementEmployee: { select: { id: true } },
      },
    });
    assertExists(existing, 404, "That swap request could not be found.", "not_found");
    assert(
      existing.status === SWAP_STATUSES.PENDING || existing.status === SWAP_STATUSES.ACCEPTED,
      409,
      "This request has already been processed.",
      "already_processed",
    );
    assert(
      existing.requesterEmployeeId !== session.employee.id || session.user.role === "ADMIN",
      409,
      "You cannot review your own swap request.",
      "self_review",
    );

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.shiftSwapRequest.updateMany({
        where: {
          id: existing.id,
          organizationId,
          status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] },
        },
        data: {
          status: SWAP_STATUSES.REJECTED,
          reviewerId: session.user.id,
          reviewerName,
          reviewedAt: new Date(),
          reviewNote: note,
        },
      });
      if (updated.count !== 1) {
        throw new ApiError(409, "This request has already been processed.", "already_processed");
      }

      await tx.shiftSwapEvent.create({
        data: {
          requestId: existing.id,
          action: SWAP_EVENTS.REJECTED,
          actorName: reviewerName,
          actorRole: session.user.role,
          note,
        },
      });

      await createNotification(tx, {
        organizationId,
        employeeId: existing.requesterEmployeeId,
        type: NOTIFICATION_TYPES.SWAP_UPDATE,
        title: "Swap request rejected",
        body: `${reviewerName} rejected the request for ${summarizeShift(existing.shift)}.${
          note ? ` Note: ${note}` : ""
        }`,
        href: "/app/swaps",
        relatedEntityType: "SWAP",
        relatedEntityId: existing.id,
        version: "rejected",
      });

      if (existing.replacementEmployeeId) {
        await createNotification(tx, {
          organizationId,
          employeeId: existing.replacementEmployeeId,
          type: NOTIFICATION_TYPES.SWAP_UPDATE,
          title: "Swap request rejected",
          body: `${reviewerName} rejected the swap request. The schedule did not change.`,
          href: "/app/swaps",
          relatedEntityType: "SWAP",
          relatedEntityId: existing.id,
          version: "rejected",
        });
      }

      return { id: existing.id, status: SWAP_STATUSES.REJECTED, message: "Request rejected. The schedule did not change." };
    });

    await processNotificationQueue({ limit: 20 });
    return jsonOk(result);
  },
);
