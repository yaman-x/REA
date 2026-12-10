import {
  assert,
  assertExists,
  jsonOk,
  requireApiEmployee,
  withErrorHandling,
} from "@/lib/api";
import { prisma } from "@/lib/db";
import { NOTIFICATION_TYPES, OPEN_SWAP_STATUSES, SWAP_EVENTS, SWAP_STATUSES } from "@/lib/domain";
import { createNotification, processNotificationQueue } from "@/lib/notifications";

export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiEmployee();
    const { id } = await context.params;
    const organizationId = session.employee.organizationId;

    const existing = await prisma.shiftSwapRequest.findFirst({
      where: { id, organizationId, requesterEmployeeId: session.employee.id },
      include: { replacementEmployee: { select: { id: true, firstName: true, lastName: true } } },
    });
    assertExists(existing, 404, "That swap request could not be found.", "not_found");
    assert(
      (OPEN_SWAP_STATUSES as readonly string[]).includes(existing.status),
      409,
      "Only a pending or accepted request can be cancelled.",
      "not_cancellable",
    );

    const actorName = `${session.employee.firstName} ${session.employee.lastName}`.trim();

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.shiftSwapRequest.updateMany({
        where: {
          id: existing.id,
          organizationId,
          requesterEmployeeId: session.employee.id,
          status: { in: [...OPEN_SWAP_STATUSES] },
        },
        data: { status: SWAP_STATUSES.CANCELLED },
      });
      assert(updated.count === 1, 409, "This request was already handled.", "not_cancellable");

      await tx.shiftSwapEvent.create({
        data: {
          requestId: existing.id,
          action: SWAP_EVENTS.CANCELLED,
          actorName,
          actorRole: session.user.role,
        },
      });

      if (existing.replacementEmployeeId) {
        await createNotification(tx, {
          organizationId,
          employeeId: existing.replacementEmployeeId,
          type: NOTIFICATION_TYPES.SWAP_UPDATE,
          title: "Swap request cancelled",
          body: `${actorName} cancelled the swap request.`,
          href: "/app/swaps",
          relatedEntityType: "SWAP",
          relatedEntityId: existing.id,
          version: "cancelled",
        });
      }

      return { id: existing.id, status: SWAP_STATUSES.CANCELLED };
    });

    await processNotificationQueue({ limit: 20 });
    return jsonOk(result);
  },
);
