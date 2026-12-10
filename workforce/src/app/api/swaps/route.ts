import {
  ApiError,
  assert,
  assertExists,
  jsonOk,
  readJsonObject,
  requireApiEmployee,
  requireString,
  withErrorHandling,
} from "@/lib/api";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import {
  NOTIFICATION_TYPES,
  OPEN_SWAP_STATUSES,
  SHIFT_STATUSES,
  SWAP_EVENTS,
  SWAP_STATUSES,
  SWAP_TYPES,
} from "@/lib/domain";
import { createNotification, notifyManagers, processNotificationQueue } from "@/lib/notifications";
import { loadSwapRequestRecord, validateSwapRequest } from "@/lib/swap-service";
import { formatISODateMedium } from "@/lib/time";

const NOTE_MAX = 500;

export const GET = withErrorHandling(async () => {
  const session = await requireApiEmployee();
  const organizationId = session.employee.organizationId;

  const requests = await prisma.shiftSwapRequest.findMany({
    where: {
      organizationId,
      OR: [
        { requesterEmployeeId: session.employee.id },
        { replacementEmployeeId: session.employee.id },
      ],
    },
    select: {
      id: true,
      requestType: true,
      status: true,
      note: true,
      reviewNote: true,
      reviewerName: true,
      createdAt: true,
      reviewedAt: true,
      completedAt: true,
      shift: {
        select: {
          id: true,
          businessDate: true,
          startAt: true,
          endAt: true,
          timezone: true,
          location: { select: { name: true } },
          position: { select: { name: true } },
        },
      },
      exchangeShift: {
        select: {
          id: true,
          businessDate: true,
          startAt: true,
          endAt: true,
          timezone: true,
          location: { select: { name: true } },
        },
      },
      requester: { select: { id: true, firstName: true, lastName: true } },
      replacementEmployee: { select: { id: true, firstName: true, lastName: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return jsonOk({ requests });
});

/**
 * Create a give-away or a direct exchange. The request is written and validated
 * inside one transaction: an ineligible request never reaches the database.
 */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);
  const organizationId = session.employee.organizationId;

  const shiftId = requireString(body.shiftId, "Shift", { max: 60 });
  const note =
    body.note == null || body.note === ""
      ? null
      : requireString(body.note, "Note", { max: NOTE_MAX });

  const requestType =
    body.requestType === SWAP_TYPES.DIRECT_EXCHANGE
      ? SWAP_TYPES.DIRECT_EXCHANGE
      : SWAP_TYPES.GIVE_AWAY;

  const replacementEmployeeId =
    body.replacementEmployeeId == null || body.replacementEmployeeId === ""
      ? null
      : requireString(body.replacementEmployeeId, "Colleague", { max: 60 });
  const exchangeShiftId =
    body.exchangeShiftId == null || body.exchangeShiftId === ""
      ? null
      : requireString(body.exchangeShiftId, "Exchange shift", { max: 60 });

  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, organizationId },
    include: { schedule: { select: { status: true } } },
  });
  assertExists(shift, 404, "That shift could not be found.", "not_found");
  assert(
    shift.employeeId === session.employee.id,
    404,
    "You can only offer your own shift.",
    "not_found",
  );
  assert(
    shift.status === SHIFT_STATUSES.SCHEDULED,
    409,
    "That shift is cancelled.",
    "shift_cancelled",
  );
  assert(
    shift.startAt.getTime() > session.now.getTime(),
    409,
    "That shift has already started or finished.",
    "shift_past",
  );
  assert(
    shift.publishedAt != null && shift.schedule.status === "PUBLISHED",
    409,
    "Only published shifts can be swapped.",
    "schedule_locked",
  );

  if (requestType === SWAP_TYPES.DIRECT_EXCHANGE) {
    assert(replacementEmployeeId, 400, "Choose a colleague to exchange with.", "validation_failed");
    assert(exchangeShiftId, 400, "Choose the colleague's shift to take in return.", "validation_failed");
  }
  assert(
    replacementEmployeeId !== session.employee.id,
    400,
    "You cannot swap with yourself.",
    "invalid_target",
  );

  if (replacementEmployeeId) {
    const replacement = await prisma.employee.findFirst({
      where: { id: replacementEmployeeId, organizationId },
      select: { id: true, status: true },
    });
    assertExists(replacement, 404, "That colleague could not be found.", "not_found");
    assert(replacement.status === "ACTIVE", 409, "That colleague is not active.", "employee_inactive");
  }

  const openOnOffered = await prisma.shiftSwapRequest.findFirst({
    where: { shiftId: shift.id, status: { in: [...OPEN_SWAP_STATUSES] } },
    select: { id: true },
  });
  assert(!openOnOffered, 409, "This shift already has an open swap request.", "duplicate_request");

  if (exchangeShiftId) {
    const exchangeShift = await prisma.shift.findFirst({
      where: { id: exchangeShiftId, organizationId },
      include: { schedule: { select: { status: true } } },
    });
    assertExists(exchangeShift, 404, "The exchange shift could not be found.", "not_found");
    assert(
      exchangeShift.employeeId === replacementEmployeeId,
      409,
      "The exchange shift must belong to the colleague you selected.",
      "invalid_exchange",
    );
    assert(
      exchangeShift.status === SHIFT_STATUSES.SCHEDULED &&
        exchangeShift.startAt.getTime() > session.now.getTime() &&
        exchangeShift.publishedAt != null &&
        exchangeShift.schedule.status === "PUBLISHED",
      409,
      "The exchange shift is not available for a swap.",
      "invalid_exchange",
    );
    const openOnExchange = await prisma.shiftSwapRequest.findFirst({
      where: { exchangeShiftId: exchangeShift.id, status: { in: [...OPEN_SWAP_STATUSES] } },
      select: { id: true },
    });
    assert(!openOnExchange, 409, "The exchange shift already has an open request.", "duplicate_request");
  }

  const created = await prisma
    .$transaction(
    async (tx) => {
      const record = await tx.shiftSwapRequest.create({
        data: {
          organizationId,
          requestType,
          requesterEmployeeId: session.employee.id,
          shiftId: shift.id,
          replacementEmployeeId,
          exchangeShiftId,
          status: SWAP_STATUSES.PENDING,
          note,
        },
      });

      await tx.shiftSwapEvent.create({
        data: {
          requestId: record.id,
          action: SWAP_EVENTS.SUBMITTED,
          actorName: `${session.employee.firstName} ${session.employee.lastName}`.trim(),
          actorRole: session.user.role,
          note,
        },
      });

      // Targeted requests are validated now. Open give-aways are validated when
      // a colleague accepts, because no replacement is known yet.
      if (replacementEmployeeId) {
        const full = await loadSwapRequestRecord(tx, record.id, organizationId);
        assertExists(full, 404, "That request could not be found.", "not_found");
        const validation = await validateSwapRequest(tx, full, session.organizationTimezone);
        if (validation.status === "INVALID") {
          throw new ApiError(
            409,
            "This swap does not pass scheduling validation.",
            "swap_invalid",
            undefined,
            {
              conflicts: [...validation.offeredConflicts, ...validation.exchangeConflicts],
              offeredConflicts: validation.offeredConflicts,
              exchangeConflicts: validation.exchangeConflicts,
            },
          );
        }

        await createNotification(tx, {
          organizationId,
          employeeId: replacementEmployeeId,
          type: NOTIFICATION_TYPES.SWAP_UPDATE,
          title: `${session.employee.firstName} ${session.employee.lastName} requested a shift swap`,
          body:
            requestType === SWAP_TYPES.DIRECT_EXCHANGE
              ? `They offered ${formatISODateMedium(shift.businessDate)} and asked for one of your shifts in return.`
              : `They offered their shift on ${formatISODateMedium(shift.businessDate)}. Review the request.`,
          href: "/app/swaps",
          relatedEntityType: "SWAP",
          relatedEntityId: record.id,
          version: "requested",
        });
      } else {
        await notifyManagers(tx, organizationId, {
          type: NOTIFICATION_TYPES.SWAP_REQUESTED,
          title: "Open shift offer posted",
          body: `${session.employee.firstName} ${session.employee.lastName} offered ${formatISODateMedium(shift.businessDate)} to eligible colleagues.`,
          href: "/app/manage/swaps",
          relatedEntityType: "SWAP",
          relatedEntityId: record.id,
          version: "requested",
        });
      }

      return record;
    },
    { timeout: 20_000 },
    )
    .catch((error) => {
      // A concurrent request for the same shift hits the partial unique index
      // (one open request per shift). Map it to the documented 409.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "This shift already has an open swap request.", "duplicate_request");
      }
      throw error;
    });

  await processNotificationQueue({ limit: 20 });

  return jsonOk(
    {
      id: created.id,
      status: created.status,
      requestType: created.requestType,
      message:
        requestType === SWAP_TYPES.DIRECT_EXCHANGE
          ? "Request sent. Your colleague must accept, then a manager must approve."
          : replacementEmployeeId
            ? "Request sent. Your colleague must accept, then a manager must approve."
            : "Offer posted. Eligible colleagues can claim it; a manager must approve the final change.",
    },
    201,
  );
});
