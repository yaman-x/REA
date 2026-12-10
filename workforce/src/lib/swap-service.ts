import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";

import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/db";
import {
  NOTIFICATION_TYPES,
  SHIFT_STATUSES,
  SWAP_EVENTS,
  SWAP_STATUSES,
  SWAP_TYPES,
} from "@/lib/domain";
import {
  evaluateExchangeSides,
  evaluateReplacementSide,
  type SwapConflict,
  type SwapEmployee,
  type SwapPolicy,
  type SwapShift,
} from "@/lib/swap-engine";
import { createNotification } from "@/lib/notifications";
import { addDaysISO, formatISODateMedium, paidMinutes } from "@/lib/time";

type DbClient = PrismaClient | Prisma.TransactionClient;

const SHIFT_FOR_SWAP = {
  id: true,
  employeeId: true,
  businessDate: true,
  timezone: true,
  startAt: true,
  endAt: true,
  breakMinutes: true,
  status: true,
  locationId: true,
  departmentId: true,
  positionId: true,
  publishedAt: true,
  revision: true,
  schedule: { select: { status: true } },
  location: { select: { name: true } },
  position: { select: { name: true } },
  department: { select: { name: true } },
} as const;

export type SwapShiftView = Prisma.ShiftGetPayload<{ select: typeof SHIFT_FOR_SWAP }>;

export type SwapValidationView = {
  status: "PENDING_ACCEPTANCE" | "VALID" | "INVALID";
  offeredConflicts: SwapConflict[];
  exchangeConflicts: SwapConflict[];
  checkedAt: Date;
};

export type SwapRequestDetail = {
  id: string;
  requestType: string;
  status: string;
  note: string | null;
  reviewNote: string | null;
  reviewerName: string | null;
  reviewedAt: Date | null;
  respondedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  shift: SwapShiftView;
  exchangeShift: SwapShiftView | null;
  requester: { id: string; name: string; positionName: string | null; locationName: string | null };
  replacement: { id: string; name: string; positionName: string | null; locationName: string | null } | null;
  events: { id: string; action: string; actorName: string; actorRole: string; note: string | null; createdAt: Date }[];
  validation: SwapValidationView;
};

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export function shiftForSwapToEngine(shift: SwapShiftView): SwapShift {
  return {
    id: shift.id,
    employeeId: shift.employeeId,
    businessDate: shift.businessDate,
    startAt: shift.startAt,
    endAt: shift.endAt,
    breakMinutes: shift.breakMinutes,
    status: shift.status,
    locationId: shift.locationId,
    departmentId: shift.departmentId,
    positionId: shift.positionId,
  };
}

/** Schedule visibility is the lock: drafts cannot be swapped. */
export function isSchedulePublished(shift: SwapShiftView): boolean {
  return shift.publishedAt != null && shift.schedule.status === "PUBLISHED";
}

export async function getSwapPolicy(client: DbClient, organizationId: string): Promise<SwapPolicy> {
  const policy = await client.schedulingPolicy.findUnique({ where: { organizationId } });
  return {
    minimumRestMinutes: policy?.minimumRestMinutes ?? 600,
    maxWeeklyMinutes: policy?.maxWeeklyMinutes ?? 0,
    timeOffBlocksAssignment: policy?.timeOffBlocksAssignment ?? true,
  };
}

async function loadSwapEmployee(
  client: DbClient,
  employeeId: string,
  organizationId: string,
  organizationTimezone: string,
): Promise<SwapEmployee> {
  const employee = await client.employee.findFirst({
    where: { id: employeeId, organizationId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      status: true,
      positionId: true,
      departmentId: true,
      primaryLocationId: true,
      displayTimezone: true,
      primaryLocation: { select: { timezone: true } },
      locations: { select: { locationId: true } },
      availability: true,
      availabilityExceptions: true,
      timeOffRequests: {
        where: { status: "APPROVED" },
        select: { startDate: true, endDate: true, type: { select: { name: true } } },
      },
    },
  });

  if (!employee) {
    throw new ApiError(404, "That employee could not be found.", "not_found");
  }

  return {
    id: employee.id,
    name: `${employee.firstName} ${employee.lastName}`.trim(),
    status: employee.status,
    positionId: employee.positionId,
    departmentId: employee.departmentId,
    locationIds: Array.from(
      new Set([
        ...employee.locations.map((row) => row.locationId),
        ...(employee.primaryLocationId ? [employee.primaryLocationId] : []),
      ]),
    ),
    timeZone: employee.displayTimezone ?? employee.primaryLocation?.timezone ?? organizationTimezone,
    weekly: employee.availability.map((row) => ({
      dayOfWeek: row.dayOfWeek,
      isAvailable: row.isAvailable,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
    })),
    exceptions: employee.availabilityExceptions.map((row) => ({
      date: row.date,
      isAvailable: row.isAvailable,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
    })),
    approvedTimeOff: employee.timeOffRequests.map((row) => ({
      startDate: row.startDate,
      endDate: row.endDate,
      typeName: row.type.name,
    })),
  };
}

async function loadNearbyShifts(
  client: DbClient,
  employeeId: string,
  organizationId: string,
  around: { startAt: Date; endAt: Date },
): Promise<SwapShift[]> {
  const rows = await client.shift.findMany({
    where: {
      employeeId,
      organizationId,
      status: SHIFT_STATUSES.SCHEDULED,
      startAt: { gte: addDays(around.startAt, -8) },
      endAt: { lte: addDays(around.endAt, 8) },
    },
    select: SHIFT_FOR_SWAP,
  });
  return rows.map(shiftForSwapToEngine);
}

const REQUEST_INCLUDE = {
  shift: { select: SHIFT_FOR_SWAP },
  exchangeShift: { select: SHIFT_FOR_SWAP },
  requester: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      position: { select: { name: true } },
      primaryLocation: { select: { name: true } },
    },
  },
  replacementEmployee: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      position: { select: { name: true } },
      primaryLocation: { select: { name: true } },
    },
  },
  events: { orderBy: { createdAt: "asc" as const } },
} as const;

type RequestRecord = Prisma.ShiftSwapRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

function toDetail(
  request: RequestRecord,
  validation: SwapValidationView,
): SwapRequestDetail {
  return {
    id: request.id,
    requestType: request.requestType,
    status: request.status,
    note: request.note,
    reviewNote: request.reviewNote,
    reviewerName: request.reviewerName,
    reviewedAt: request.reviewedAt,
    respondedAt: request.respondedAt,
    completedAt: request.completedAt,
    createdAt: request.createdAt,
    shift: request.shift,
    exchangeShift: request.exchangeShift,
    requester: {
      id: request.requester.id,
      name: `${request.requester.firstName} ${request.requester.lastName}`.trim(),
      positionName: request.requester.position?.name ?? null,
      locationName: request.requester.primaryLocation?.name ?? null,
    },
    replacement: request.replacementEmployee
      ? {
          id: request.replacementEmployee.id,
          name: `${request.replacementEmployee.firstName} ${request.replacementEmployee.lastName}`.trim(),
          positionName: request.replacementEmployee.position?.name ?? null,
          locationName: request.replacementEmployee.primaryLocation?.name ?? null,
        }
      : null,
    events: request.events.map((event) => ({
      id: event.id,
      action: event.action,
      actorName: event.actorName,
      actorRole: event.actorRole,
      note: event.note,
      createdAt: event.createdAt,
    })),
    validation,
  };
}

/**
 * Re-run every scheduling rule against the latest database state. A request
 * with no replacement employee yet cannot be validated; it is waiting for an
 * eligible colleague to accept.
 */
export async function validateSwapRequest(
  client: DbClient,
  request: RequestRecord,
  organizationTimezone: string,
): Promise<SwapValidationView> {
  const checkedAt = new Date();
  if (!request.replacementEmployeeId || !request.replacementEmployee) {
    return {
      status: "PENDING_ACCEPTANCE",
      offeredConflicts: [],
      exchangeConflicts: [],
      checkedAt,
    };
  }

  if (
    request.requestType === SWAP_TYPES.DIRECT_EXCHANGE &&
    (!request.exchangeShift || request.exchangeShift.employeeId !== request.replacementEmployeeId)
  ) {
    return {
      status: "INVALID",
      offeredConflicts: [
        {
          code: "EXCHANGE_SHIFT_INVALID",
          message: "The other shift in this exchange is no longer assigned to the replacement employee.",
        },
      ],
      exchangeConflicts: [],
      checkedAt,
    };
  }

  const policy = await getSwapPolicy(client, request.organizationId);
  const offeredShift = shiftForSwapToEngine(request.shift);
  const requester = await loadSwapEmployee(
    client,
    request.requesterEmployeeId,
    request.organizationId,
    organizationTimezone,
  );
  const replacement = await loadSwapEmployee(
    client,
    request.replacementEmployeeId,
    request.organizationId,
    organizationTimezone,
  );

  const requesterShifts = (
    await loadNearbyShifts(client, requester.id, request.organizationId, offeredShift)
  ).filter((row) => row.id !== offeredShift.id);

  if (request.requestType !== SWAP_TYPES.DIRECT_EXCHANGE || !request.exchangeShift) {
    const replacementShifts = (
      await loadNearbyShifts(client, replacement.id, request.organizationId, offeredShift)
    ).filter((row) => row.id !== offeredShift.id);

    const result = evaluateReplacementSide({
      targetShift: offeredShift,
      candidate: replacement,
      otherShifts: replacementShifts,
      schedulePublished: isSchedulePublished(request.shift),
      policy,
      now: checkedAt,
    });

    return {
      status: result.allowed ? "VALID" : "INVALID",
      offeredConflicts: result.conflicts,
      exchangeConflicts: [],
      checkedAt,
    };
  }

  const exchangeShift = shiftForSwapToEngine(request.exchangeShift);
  const replacementShifts = (
    await loadNearbyShifts(client, replacement.id, request.organizationId, offeredShift)
  ).filter((row) => row.id !== exchangeShift.id && row.id !== offeredShift.id);

  const result = evaluateExchangeSides({
    offeredShift,
    offeredSchedulePublished: isSchedulePublished(request.shift),
    offeredOwner: requester,
    offeredOwnerOtherShifts: requesterShifts,
    exchangeShift,
    exchangeSchedulePublished: isSchedulePublished(request.exchangeShift),
    replacement,
    replacementOtherShifts: replacementShifts,
    policy,
    now: checkedAt,
  });

  return {
    status: result.allowed ? "VALID" : "INVALID",
    offeredConflicts: result.offeredConflicts,
    exchangeConflicts: result.exchangeConflicts,
    checkedAt,
  };
}

export async function loadSwapRequestRecord(
  client: DbClient,
  requestId: string,
  organizationId: string,
): Promise<RequestRecord | null> {
  return client.shiftSwapRequest.findFirst({
    where: { id: requestId, organizationId },
    include: REQUEST_INCLUDE,
  });
}

export async function getSwapRequestDetail(
  requestId: string,
  organizationId: string,
  organizationTimezone: string,
): Promise<SwapRequestDetail | null> {
  const request = await loadSwapRequestRecord(prisma, requestId, organizationId);
  if (!request) return null;
  const validation = await validateSwapRequest(prisma, request, organizationTimezone);
  return toDetail(request, validation);
}

export type SwapNotification = {
  employeeId: string;
  title: string;
  body: string;
};

export function summarizeShift(shift: { businessDate: string; location: { name: string } }): string {
  return `${formatISODateMedium(shift.businessDate)} at ${shift.location.name}`;
}

async function writeNotification(
  client: DbClient,
  organizationId: string,
  notification: SwapNotification,
  requestId: string,
) {
  await createNotification(client, {
    organizationId,
    employeeId: notification.employeeId,
    type: NOTIFICATION_TYPES.SWAP_UPDATE,
    title: notification.title,
    body: notification.body,
    href: "/app/swaps",
    relatedEntityType: "SWAP",
    relatedEntityId: requestId,
    version: "approved",
  });
}

/**
 * Approve an accepted request and move the shift in one transaction.
 *
 * Concurrency: the request row is claimed with a conditional update on
 * `status = ACCEPTED`. Each shift is updated with a conditional filter on its
 * current employee and revision. A second manager, or a schedule change that
 * happened after the request was accepted, fails the whole transaction.
 */
export async function approveSwapInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    requestId: string;
    organizationId: string;
    organizationTimezone: string;
    reviewerId: string;
    reviewerEmployeeId: string;
    reviewerName: string;
    reviewerRole: string;
    note: string | null;
  },
): Promise<{ requestId: string; status: string; shiftIds: string[]; message: string }> {
  const request = await loadSwapRequestRecord(tx, input.requestId, input.organizationId);
  if (!request) throw new ApiError(404, "That swap request could not be found.", "not_found");
  if (request.requesterEmployeeId === input.reviewerEmployeeId) {
    throw new ApiError(409, "You cannot approve your own swap request.", "self_review");
  }
  if (request.status !== SWAP_STATUSES.ACCEPTED) {
    throw new ApiError(
      409,
      "This request is not awaiting manager approval.",
      "already_processed",
    );
  }
  if (!request.replacementEmployeeId || !request.replacementEmployee) {
    throw new ApiError(409, "No replacement employee has accepted this request.", "not_accepted");
  }

  const now = new Date();
  const claimed = await tx.shiftSwapRequest.updateMany({
    where: { id: request.id, organizationId: input.organizationId, status: SWAP_STATUSES.ACCEPTED },
    data: {
      status: SWAP_STATUSES.APPROVED,
      reviewerId: input.reviewerId,
      reviewerName: input.reviewerName,
      reviewedAt: now,
      reviewNote: input.note,
      completedAt: now,
    },
  });
  if (claimed.count !== 1) {
    throw new ApiError(409, "Another manager has already handled this request.", "already_processed");
  }

  const validation = await validateSwapRequest(tx, request, input.organizationTimezone);
  if (validation.status !== "VALID") {
    throw new ApiError(
      409,
      "This swap no longer passes scheduling validation. Refresh the request and review the conflicts.",
      "swap_invalid",
      undefined,
      {
        conflicts: [...validation.offeredConflicts, ...validation.exchangeConflicts],
        offeredConflicts: validation.offeredConflicts,
        exchangeConflicts: validation.exchangeConflicts,
      },
    );
  }

  const offeredShift = request.shift;
  const offeredUpdate = await tx.shift.updateMany({
    where: {
      id: offeredShift.id,
      organizationId: input.organizationId,
      employeeId: offeredShift.employeeId,
      revision: offeredShift.revision,
      status: SHIFT_STATUSES.SCHEDULED,
    },
    data: {
      employeeId: request.replacementEmployeeId,
      revision: { increment: 1 },
      availabilityStatus: "UNCHECKED",
      availabilityNote: null,
      availabilityCheckedAt: null,
    },
  });
  if (offeredUpdate.count !== 1) {
    throw new ApiError(
      409,
      "The original shift assignment changed while this request was open. Reject the request and create a new one.",
      "assignment_changed",
    );
  }

  const history = [
    {
      organizationId: input.organizationId,
      shiftId: offeredShift.id,
      swapRequestId: request.id,
      previousEmployeeId: request.requesterEmployeeId,
      previousEmployeeName: request.requester
        ? `${request.requester.firstName} ${request.requester.lastName}`.trim()
        : null,
      newEmployeeId: request.replacementEmployeeId,
      newEmployeeName: `${request.replacementEmployee.firstName} ${request.replacementEmployee.lastName}`.trim(),
      action:
        request.requestType === SWAP_TYPES.DIRECT_EXCHANGE ? "EXCHANGED" : "REASSIGNED",
      shiftRevision: offeredShift.revision + 1,
      actorUserId: input.reviewerId,
      actorName: input.reviewerName,
      note: input.note,
    },
  ];

  const shiftIds = [offeredShift.id];

  if (request.requestType === SWAP_TYPES.DIRECT_EXCHANGE) {
    if (!request.exchangeShift) {
      throw new ApiError(409, "The exchange shift is missing.", "invalid_exchange");
    }
    const exchangeShift = request.exchangeShift;
    const exchangeUpdate = await tx.shift.updateMany({
      where: {
        id: exchangeShift.id,
        organizationId: input.organizationId,
        employeeId: request.replacementEmployeeId,
        revision: exchangeShift.revision,
        status: SHIFT_STATUSES.SCHEDULED,
      },
      data: {
        employeeId: request.requesterEmployeeId,
        revision: { increment: 1 },
        availabilityStatus: "UNCHECKED",
        availabilityNote: null,
        availabilityCheckedAt: null,
      },
    });
    if (exchangeUpdate.count !== 1) {
      throw new ApiError(
        409,
        "The exchange shift changed while this request was open. The swap was not applied.",
        "assignment_changed",
      );
    }

    shiftIds.push(exchangeShift.id);
    history.push({
      organizationId: input.organizationId,
      shiftId: exchangeShift.id,
      swapRequestId: request.id,
      previousEmployeeId: request.replacementEmployeeId,
      previousEmployeeName: `${request.replacementEmployee.firstName} ${request.replacementEmployee.lastName}`.trim(),
      newEmployeeId: request.requesterEmployeeId,
      newEmployeeName: request.requester
        ? `${request.requester.firstName} ${request.requester.lastName}`.trim()
        : "Requester",
      action: "EXCHANGED",
      shiftRevision: exchangeShift.revision + 1,
      actorUserId: input.reviewerId,
      actorName: input.reviewerName,
      note: input.note,
    });
  }

  await tx.shiftAssignmentHistory.createMany({ data: history });

  await tx.shiftSwapEvent.create({
    data: {
      requestId: request.id,
      action: SWAP_EVENTS.APPROVED,
      actorName: input.reviewerName,
      actorRole: input.reviewerRole,
      note: input.note,
    },
  });

  const requesterName = `${request.requester.firstName} ${request.requester.lastName}`.trim();
  const replacementName = `${request.replacementEmployee.firstName} ${request.replacementEmployee.lastName}`.trim();

  await writeNotification(
    tx,
    input.organizationId,
    {
      employeeId: request.requesterEmployeeId,
      title: "Shift swap approved",
      body:
        request.requestType === SWAP_TYPES.DIRECT_EXCHANGE
          ? `Your shift on ${summarizeShift(offeredShift)} now belongs to ${replacementName}. You received their exchange shift. Check your schedule.`
          : `Your shift on ${summarizeShift(offeredShift)} was reassigned to ${replacementName}. Check your schedule.`,
    },
    request.id,
  );

  await writeNotification(
    tx,
    input.organizationId,
    {
      employeeId: request.replacementEmployeeId,
      title: "Shift swap approved",
      body:
        request.requestType === SWAP_TYPES.DIRECT_EXCHANGE
          ? `You now work ${summarizeShift(offeredShift)} and ${requesterName} takes your exchange shift. Check your schedule.`
          : `You now work ${summarizeShift(offeredShift)}. Check your schedule.`,
    },
    request.id,
  );

  return {
    requestId: request.id,
    status: SWAP_STATUSES.APPROVED,
    shiftIds,
    message:
      request.requestType === SWAP_TYPES.DIRECT_EXCHANGE
        ? "Swap approved. Both shifts were reassigned in one transaction."
        : "Swap approved. The shift was reassigned and the employee notified.",
  };
}

/** Manager-assisted replacement: create an accepted request and apply it. */
export async function managerReplaceShift(input: {
  organizationId: string;
  organizationTimezone: string;
  shiftId: string;
  replacementEmployeeId: string;
  reviewerId: string;
  reviewerEmployeeId: string;
  reviewerName: string;
  reviewerRole: string;
  note: string | null;
}): Promise<{ requestId: string; status: string; shiftIds: string[]; message: string }> {
  return prisma.$transaction(
    async (tx) => {
      const shift = await tx.shift.findFirst({
        where: { id: input.shiftId, organizationId: input.organizationId },
        include: { schedule: { select: { status: true } } },
      });
      if (!shift) throw new ApiError(404, "That shift could not be found.", "not_found");
      if (shift.status !== SHIFT_STATUSES.SCHEDULED) {
        throw new ApiError(409, "That shift is cancelled.", "shift_cancelled");
      }
      if (shift.publishedAt == null || shift.schedule.status !== "PUBLISHED") {
        throw new ApiError(409, "Only published shifts can be replaced.", "schedule_locked");
      }
      if (shift.startAt.getTime() <= Date.now()) {
        throw new ApiError(409, "That shift has already started or finished.", "shift_past");
      }
      if (shift.employeeId === input.replacementEmployeeId) {
        throw new ApiError(409, "That employee already owns the shift.", "same_employee");
      }

      const replacement = await tx.employee.findFirst({
        where: { id: input.replacementEmployeeId, organizationId: input.organizationId },
        select: { id: true, status: true },
      });
      if (!replacement) throw new ApiError(404, "That employee could not be found.", "not_found");
      if (replacement.status !== "ACTIVE") {
        throw new ApiError(409, "That employee is not active.", "employee_inactive");
      }

      const existing = await tx.shiftSwapRequest.findFirst({
        where: {
          organizationId: input.organizationId,
          shiftId: input.shiftId,
          status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] },
        },
        select: { id: true },
      });
      if (existing) {
        throw new ApiError(409, "This shift already has an open swap request.", "duplicate_request");
      }

      let created;
      try {
        created = await tx.shiftSwapRequest.create({
          data: {
            organizationId: input.organizationId,
            requestType: SWAP_TYPES.MANAGER_REPLACEMENT,
            requesterEmployeeId: shift.employeeId,
            shiftId: shift.id,
            replacementEmployeeId: input.replacementEmployeeId,
            status: SWAP_STATUSES.ACCEPTED,
            note: input.note,
            respondedAt: new Date(),
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new ApiError(409, "This shift already has an open swap request.", "duplicate_request");
        }
        throw error;
      }

      await tx.shiftSwapEvent.create({
        data: {
          requestId: created.id,
          action: SWAP_EVENTS.SUBMITTED,
          actorName: input.reviewerName,
          actorRole: input.reviewerRole,
          note: "Manager-selected replacement.",
        },
      });

      return approveSwapInTransaction(tx, {
        requestId: created.id,
        organizationId: input.organizationId,
        organizationTimezone: input.organizationTimezone,
        reviewerId: input.reviewerId,
        reviewerEmployeeId: input.reviewerEmployeeId,
        reviewerName: input.reviewerName,
        reviewerRole: input.reviewerRole,
        note: input.note,
      });
    },
    { timeout: 20_000 },
  );
}

/** Shifts the authenticated employee may offer for a swap. */
export async function getSwappableShifts(organizationId: string, employeeId: string, now: Date) {
  return prisma.shift.findMany({
    where: {
      organizationId,
      employeeId,
      status: SHIFT_STATUSES.SCHEDULED,
      publishedAt: { not: null },
      schedule: { status: "PUBLISHED" },
      startAt: { gt: now },
      swapOffers: {
        none: { status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] } },
      },
    },
    select: SHIFT_FOR_SWAP,
    orderBy: { startAt: "asc" },
    take: 40,
  });
}

export type EligibleColleague = {
  id: string;
  name: string;
  positionName: string | null;
  locationName: string | null;
  exchangeShifts: SwapShiftView[];
};

/**
 * Colleagues who pass every rule for the offered shift. For each colleague we
 * also list their own shifts that the requester may take in a direct exchange.
 */
export async function getEligibleColleagues(input: {
  organizationId: string;
  organizationTimezone: string;
  offeredShiftId: string;
  requesterEmployeeId: string;
}): Promise<{ shift: SwapShiftView; colleagues: EligibleColleague[] }> {
  const shift = await prisma.shift.findFirst({
    where: { id: input.offeredShiftId, organizationId: input.organizationId },
    select: SHIFT_FOR_SWAP,
  });
  if (!shift) throw new ApiError(404, "That shift could not be found.", "not_found");

  const policy = await getSwapPolicy(prisma, input.organizationId);
  const offeredShift = shiftForSwapToEngine(shift);
  const requester = await loadSwapEmployee(
    prisma,
    input.requesterEmployeeId,
    input.organizationId,
    input.organizationTimezone,
  );

  const candidates = await prisma.employee.findMany({
    where: {
      organizationId: input.organizationId,
      id: { not: input.requesterEmployeeId },
      status: "ACTIVE",
      ...(shift.positionId ? { positionId: shift.positionId } : {}),
      ...(shift.departmentId ? { departmentId: shift.departmentId } : {}),
      OR: [
        { primaryLocationId: shift.locationId },
        { locations: { some: { locationId: shift.locationId } } },
      ],
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      position: { select: { name: true } },
      primaryLocation: { select: { name: true } },
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: 50,
  });

  const colleagues: EligibleColleague[] = [];
  for (const candidate of candidates) {
    const replacement = await loadSwapEmployee(
      prisma,
      candidate.id,
      input.organizationId,
      input.organizationTimezone,
    );
    const replacementShifts = (
      await loadNearbyShifts(prisma, replacement.id, input.organizationId, offeredShift)
    ).filter((row) => row.id !== offeredShift.id);

    const side = evaluateReplacementSide({
      targetShift: offeredShift,
      candidate: replacement,
      otherShifts: replacementShifts,
      schedulePublished: isSchedulePublished(shift),
      policy,
      now: new Date(),
    });
    if (!side.allowed) continue;

    const ownShifts = await prisma.shift.findMany({
      where: {
        organizationId: input.organizationId,
        employeeId: candidate.id,
        status: SHIFT_STATUSES.SCHEDULED,
        publishedAt: { not: null },
        schedule: { status: "PUBLISHED" },
        startAt: { gt: new Date() },
        swapExchanges: {
          none: { status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] } },
        },
      },
      select: SHIFT_FOR_SWAP,
      orderBy: { startAt: "asc" },
      take: 12,
    });

    const exchangeShifts: SwapShiftView[] = [];
    for (const own of ownShifts) {
      const exchange = shiftForSwapToEngine(own);
      const requesterOtherShifts = (
        await loadNearbyShifts(prisma, requester.id, input.organizationId, exchange)
      ).filter((row) => row.id !== offeredShift.id);
      const otherSide = evaluateReplacementSide({
        targetShift: exchange,
        candidate: requester,
        otherShifts: requesterOtherShifts,
        schedulePublished: isSchedulePublished(own),
        policy,
        now: new Date(),
      });
      if (otherSide.allowed) exchangeShifts.push(own);
    }

    colleagues.push({
      id: candidate.id,
      name: `${candidate.firstName} ${candidate.lastName}`.trim(),
      positionName: candidate.position?.name ?? null,
      locationName: candidate.primaryLocation?.name ?? null,
      exchangeShifts,
    });
  }

  return { shift, colleagues };
}

/** Human summary used in notifications and manager cards. */
export function shiftSummary(shift: SwapShiftView): string {
  return `${formatISODateMedium(shift.businessDate)} · ${Math.round(
    paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes) / 60,
  )}h`;
}

export type SwapEmployeeContext = {
  id: string;
  name: string;
  timeZone: string;
  positionName: string | null;
  locationName: string | null;
  weekly: { dayOfWeek: number; isAvailable: boolean; startMinute: number | null; endMinute: number | null }[];
  exceptions: { date: string; isAvailable: boolean; startMinute: number | null; endMinute: number | null; note: string | null }[];
  timeOff: { startDate: string; endDate: string; typeName: string }[];
  upcomingShifts: {
    id: string;
    businessDate: string;
    startAt: Date;
    endAt: Date;
    timezone: string;
    locationName: string;
    positionName: string | null;
    status: string;
  }[];
};

async function loadEmployeeContext(
  client: DbClient,
  employeeId: string,
  organizationId: string,
  organizationTimezone: string,
): Promise<SwapEmployeeContext> {
  const employee = await client.employee.findFirst({
    where: { id: employeeId, organizationId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      displayTimezone: true,
      primaryLocation: { select: { name: true, timezone: true } },
      position: { select: { name: true } },
      availability: true,
      availabilityExceptions: { orderBy: { date: "asc" }, take: 20 },
      timeOffRequests: {
        where: { status: "APPROVED", endDate: { gte: new Date().toISOString().slice(0, 10) } },
        select: { startDate: true, endDate: true, type: { select: { name: true } } },
      },
      shifts: {
        where: {
          organizationId,
          status: SHIFT_STATUSES.SCHEDULED,
          endAt: { gte: new Date() },
        },
        select: {
          id: true,
          businessDate: true,
          startAt: true,
          endAt: true,
          timezone: true,
          status: true,
          location: { select: { name: true } },
          position: { select: { name: true } },
        },
        orderBy: { startAt: "asc" },
        take: 15,
      },
    },
  });
  if (!employee) throw new ApiError(404, "That employee could not be found.", "not_found");

  return {
    id: employee.id,
    name: `${employee.firstName} ${employee.lastName}`.trim(),
    timeZone: employee.displayTimezone ?? employee.primaryLocation?.timezone ?? organizationTimezone,
    positionName: employee.position?.name ?? null,
    locationName: employee.primaryLocation?.name ?? null,
    weekly: employee.availability.map((row) => ({
      dayOfWeek: row.dayOfWeek,
      isAvailable: row.isAvailable,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
    })),
    exceptions: employee.availabilityExceptions.map((row) => ({
      date: row.date,
      isAvailable: row.isAvailable,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
      note: row.note,
    })),
    timeOff: employee.timeOffRequests.map((row) => ({
      startDate: row.startDate,
      endDate: row.endDate,
      typeName: row.type.name,
    })),
    upcomingShifts: employee.shifts.map((row) => ({
      id: row.id,
      businessDate: row.businessDate,
      startAt: row.startAt,
      endAt: row.endAt,
      timezone: row.timezone,
      locationName: row.location.name,
      positionName: row.position?.name ?? null,
      status: row.status,
    })),
  };
}

export type ManagerSwapDetail = SwapRequestDetail & {
  requesterContext: SwapEmployeeContext;
  replacementContext: SwapEmployeeContext | null;
};

export async function getManagerSwapDetail(
  requestId: string,
  organizationId: string,
  organizationTimezone: string,
): Promise<ManagerSwapDetail | null> {
  const detail = await getSwapRequestDetail(requestId, organizationId, organizationTimezone);
  if (!detail) return null;
  const requesterContext = await loadEmployeeContext(
    prisma,
    detail.requester.id,
    organizationId,
    organizationTimezone,
  );
  const replacementContext = detail.replacement
    ? await loadEmployeeContext(prisma, detail.replacement.id, organizationId, organizationTimezone)
    : null;
  return { ...detail, requesterContext, replacementContext };
}

export { addDaysISO };
