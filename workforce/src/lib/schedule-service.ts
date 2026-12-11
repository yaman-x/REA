import "server-only";

import { Prisma } from "@prisma/client";

import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { NOTIFICATION_TYPES, SHIFT_STATUSES, SWAP_EVENTS, SWAP_STATUSES } from "@/lib/domain";
import { createNotification, createNotificationsBulk } from "@/lib/notifications";
import { getSchedulingPolicy } from "@/lib/queries";
import { decideShiftAssignment, evaluateShiftAvailability } from "@/lib/scheduling";
import { businessDate, formatISODateMedium, isValidTimezone } from "@/lib/time";

const MAX_SHIFT_MINUTES = 16 * 60;
const MAX_BREAK_MINUTES = 8 * 60;

export type ShiftInput = {
  organizationId: string;
  organizationTimezone: string;
  scheduleId: string;
  employeeId: string;
  startAt: Date;
  endAt: Date;
  breakMinutes?: number;
  departmentId?: string | null;
  positionId?: string | null;
  managerNotes?: string | null;
  employeeNote?: string | null;
  override?: { note?: string | null } | null;
};

/** PostgreSQL exclusion violation (23P01) from the no-double-booking rule. */
export function isOverlapViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (/shift_employee_no_overlap|conflicting key value|exclusion/i.test(error.message)) return true;
  }
  const text = error instanceof Error ? error.message : String(error);
  return (
    text.includes("shift_employee_no_overlap") ||
    text.includes("23P01") ||
    /conflicting key value violates exclusion/i.test(text)
  );
}

function shiftSummary(input: { businessDate: string; locationName: string }): string {
  return `${formatISODateMedium(input.businessDate)} at ${input.locationName}`;
}

async function loadEmployeeForAssignment(
  client: Prisma.TransactionClient | typeof prisma,
  organizationId: string,
  employeeId: string,
) {
  const employee = await client.employee.findFirst({
    where: { id: employeeId, organizationId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      status: true,
      displayTimezone: true,
      primaryLocation: { select: { timezone: true } },
      availability: true,
      availabilityExceptions: true,
      timeOffRequests: {
        where: { status: "APPROVED" },
        select: { startDate: true, endDate: true, type: { select: { name: true } } },
      },
    },
  });
  if (!employee) throw new ApiError(404, "That employee could not be found.", "not_found");
  if (employee.status === "TERMINATED") {
    throw new ApiError(409, "That employee is not active.", "employee_inactive");
  }
  return employee;
}

function validateTimes(startAt: Date, endAt: Date, breakMinutes: number): void {
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    throw new ApiError(400, "Shift times must be valid dates.", "validation_failed");
  }
  const minutes = (endAt.getTime() - startAt.getTime()) / 60_000;
  if (minutes <= 0) {
    throw new ApiError(400, "A shift must end after it starts.", "validation_failed");
  }
  if (minutes > MAX_SHIFT_MINUTES) {
    throw new ApiError(400, "A shift cannot be longer than 16 hours.", "validation_failed");
  }
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > MAX_BREAK_MINUTES) {
    throw new ApiError(400, "Break minutes must be a whole number between 0 and 480.", "validation_failed");
  }
  if (breakMinutes >= minutes) {
    throw new ApiError(400, "The break must be shorter than the shift.", "validation_failed");
  }
}

async function assertInOrganization(
  model: "department" | "position",
  id: string,
  organizationId: string,
): Promise<void> {
  const row =
    model === "department"
      ? await prisma.department.findFirst({ where: { id, organizationId }, select: { id: true } })
      : await prisma.position.findFirst({ where: { id, organizationId }, select: { id: true } });
  if (!row) throw new ApiError(404, `That ${model} could not be found.`, "not_found");
}

function availabilityDecisionInput(
  employee: Awaited<ReturnType<typeof loadEmployeeForAssignment>>,
  organizationTimezone: string,
  shift: { businessDate: string; startAt: Date; endAt: Date },
  policy: { timeOffBlocksAssignment: boolean; availabilityEnforcement: string; allowOverride: boolean; requireOverrideNote: boolean },
  override: { note?: string | null } | null,
) {
  const timeZone =
    employee.displayTimezone ?? employee.primaryLocation?.timezone ?? organizationTimezone;
  const evaluation = evaluateShiftAvailability({
    shift,
    timeZone,
    weekly: employee.availability,
    exceptions: employee.availabilityExceptions,
    approvedTimeOff: employee.timeOffRequests.map((row) => ({
      startDate: row.startDate,
      endDate: row.endDate,
      typeName: row.type.name,
    })),
    timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
  });
  return {
    timeZone,
    decision: decideShiftAssignment({ evaluation, policy, override }),
  };
}

export async function createShift(input: ShiftInput) {
  validateTimes(input.startAt, input.endAt, input.breakMinutes ?? 0);

  const schedule = await prisma.schedule.findFirst({
    where: { id: input.scheduleId, organizationId: input.organizationId },
    include: { location: { select: { id: true, name: true, timezone: true } } },
  });
  if (!schedule) throw new ApiError(404, "That schedule could not be found.", "not_found");
  const timezone = isValidTimezone(schedule.location.timezone)
    ? schedule.location.timezone
    : input.organizationTimezone;

  const employee = await loadEmployeeForAssignment(prisma, input.organizationId, input.employeeId);
  if (input.departmentId) await assertInOrganization("department", input.departmentId, input.organizationId);
  if (input.positionId) await assertInOrganization("position", input.positionId, input.organizationId);

  const policy = await getSchedulingPolicy(input.organizationId);
  const day = businessDate(input.startAt, timezone);
  const { decision } = availabilityDecisionInput(
    employee,
    input.organizationTimezone,
    { businessDate: day, startAt: input.startAt, endAt: input.endAt },
    policy,
    input.override ?? null,
  );

  if (!decision.allowed) {
    throw new ApiError(
      409,
      "This shift conflicts with the employee's availability. Add an override note to assign it anyway.",
      "availability_conflict",
      undefined,
      { conflicts: decision.conflicts, mode: decision.mode },
    );
  }

  const overlapping = await prisma.shift.findFirst({
    where: {
      organizationId: input.organizationId,
      employeeId: input.employeeId,
      status: SHIFT_STATUSES.SCHEDULED,
      startAt: { lt: input.endAt },
      endAt: { gt: input.startAt },
    },
    select: { id: true, businessDate: true, startAt: true, endAt: true },
  });
  if (overlapping) {
    throw new ApiError(
      409,
      "That employee already has a shift that overlaps this time.",
      "double_booking",
      undefined,
      { conflictingShiftId: overlapping.id },
    );
  }

  const published = schedule.status === "PUBLISHED";
  try {
    return await prisma.$transaction(async (tx) => {
      const shift = await tx.shift.create({
        data: {
          organizationId: input.organizationId,
          scheduleId: schedule.id,
          employeeId: employee.id,
          locationId: schedule.locationId,
          departmentId: input.departmentId ?? null,
          positionId: input.positionId ?? null,
          businessDate: day,
          timezone,
          startAt: input.startAt,
          endAt: input.endAt,
          breakMinutes: input.breakMinutes ?? 0,
          status: SHIFT_STATUSES.SCHEDULED,
          managerNotes: input.managerNotes ?? null,
          employeeNote: input.employeeNote ?? null,
          availabilityStatus: decision.status,
          availabilityNote: decision.overrideApplied ? (input.override?.note ?? null) : null,
          availabilityCheckedAt: new Date(),
          publishedAt: published ? new Date() : null,
        },
      });

      if (published) {
        await createNotification(tx, {
          organizationId: input.organizationId,
          employeeId: employee.id,
          type: NOTIFICATION_TYPES.SHIFT_ASSIGNED,
          title: "New shift assigned",
          body: `You were assigned ${shiftSummary({
            businessDate: day,
            locationName: schedule.location.name,
          })}.`,
          href: "/app/schedule",
          relatedEntityType: "SHIFT",
          relatedEntityId: shift.id,
          version: `create:${shift.revision}`,
        });
      }

      return shift;
    });
  } catch (error) {
    if (isOverlapViolation(error)) {
      throw new ApiError(
        409,
        "That employee already has a shift that overlaps this time.",
        "double_booking",
      );
    }
    throw error;
  }
}

export type ShiftPatch = {
  startAt?: Date;
  endAt?: Date;
  breakMinutes?: number;
  departmentId?: string | null;
  positionId?: string | null;
  managerNotes?: string | null;
  employeeNote?: string | null;
  override?: { note?: string | null } | null;
};

/**
 * Edit a shift with optimistic concurrency. The caller may send the revision it
 * read; the conditional update then fails with 409 if another manager saved
 * first, so one edit cannot silently overwrite the other.
 */
export async function updateShift(input: {
  organizationId: string;
  organizationTimezone: string;
  shiftId: string;
  expectedRevision?: number;
  patch: ShiftPatch;
}) {
  const current = await prisma.shift.findFirst({
    where: { id: input.shiftId, organizationId: input.organizationId },
    include: {
      schedule: { select: { status: true } },
      location: { select: { name: true, timezone: true } },
    },
  });
  if (!current) throw new ApiError(404, "That shift could not be found.", "not_found");
  if (current.status !== SHIFT_STATUSES.SCHEDULED) {
    throw new ApiError(409, "That shift is cancelled.", "shift_cancelled");
  }

  const expectedRevision = input.expectedRevision ?? current.revision;
  const startAt = input.patch.startAt ?? current.startAt;
  const endAt = input.patch.endAt ?? current.endAt;
  const breakMinutes = input.patch.breakMinutes ?? current.breakMinutes;
  validateTimes(startAt, endAt, breakMinutes);

  if (input.patch.departmentId) {
    await assertInOrganization("department", input.patch.departmentId, input.organizationId);
  }
  if (input.patch.positionId) {
    await assertInOrganization("position", input.patch.positionId, input.organizationId);
  }

  const timezone = isValidTimezone(current.location.timezone)
    ? current.location.timezone
    : input.organizationTimezone;
  const day = businessDate(startAt, timezone);
  const employee = await loadEmployeeForAssignment(prisma, input.organizationId, current.employeeId);
  const policy = await getSchedulingPolicy(input.organizationId);
  const { decision } = availabilityDecisionInput(
    employee,
    input.organizationTimezone,
    { businessDate: day, startAt, endAt },
    policy,
    input.patch.override ?? null,
  );
  if (!decision.allowed) {
    throw new ApiError(
      409,
      "This change conflicts with the employee's availability.",
      "availability_conflict",
      undefined,
      { conflicts: decision.conflicts, mode: decision.mode },
    );
  }

  const overlapping = await prisma.shift.findFirst({
    where: {
      id: { not: current.id },
      organizationId: input.organizationId,
      employeeId: current.employeeId,
      status: SHIFT_STATUSES.SCHEDULED,
      startAt: { lt: endAt },
      endAt: { gt: startAt },
    },
    select: { id: true },
  });
  if (overlapping) {
    throw new ApiError(
      409,
      "That employee already has a shift that overlaps this time.",
      "double_booking",
    );
  }

  const published = current.publishedAt != null && current.schedule.status === "PUBLISHED";
  try {
    return await prisma.$transaction(async (tx) => {
      const claimed = await tx.shift.updateMany({
        where: {
          id: current.id,
          organizationId: input.organizationId,
          revision: expectedRevision,
          status: SHIFT_STATUSES.SCHEDULED,
        },
        data: {
          startAt,
          endAt,
          breakMinutes,
          businessDate: day,
          ...(input.patch.departmentId === undefined ? {} : { departmentId: input.patch.departmentId }),
          ...(input.patch.positionId === undefined ? {} : { positionId: input.patch.positionId }),
          ...(input.patch.managerNotes === undefined ? {} : { managerNotes: input.patch.managerNotes }),
          ...(input.patch.employeeNote === undefined ? {} : { employeeNote: input.patch.employeeNote }),
          availabilityStatus: decision.status,
          availabilityNote: decision.overrideApplied ? (input.patch.override?.note ?? null) : null,
          availabilityCheckedAt: new Date(),
          revision: { increment: 1 },
        },
      });
      if (claimed.count !== 1) {
        throw new ApiError(
          409,
          "Another manager changed this shift. Reload it and try again.",
          "revision_conflict",
        );
      }

      const shift = await tx.shift.findUniqueOrThrow({ where: { id: current.id } });

      if (published) {
        await createNotification(tx, {
          organizationId: input.organizationId,
          employeeId: current.employeeId,
          type: NOTIFICATION_TYPES.SHIFT_CHANGED,
          title: "Shift changed",
          body: `Your shift on ${formatISODateMedium(day)} at ${current.location.name} was updated. Check your schedule.`,
          href: "/app/schedule",
          relatedEntityType: "SHIFT",
          relatedEntityId: shift.id,
          version: `edit:${shift.revision}`,
        });
      }

      return shift;
    });
  } catch (error) {
    if (isOverlapViolation(error)) {
      throw new ApiError(
        409,
        "That employee already has a shift that overlaps this time.",
        "double_booking",
      );
    }
    throw error;
  }
}

/**
 * Publish a draft schedule. The draft row is claimed with a conditional update,
 * so two managers pressing publish at the same time produce one publish and one
 * set of shift notifications.
 */
export async function publishSchedule(input: { organizationId: string; scheduleId: string }) {
  const schedule = await prisma.schedule.findFirst({
    where: { id: input.scheduleId, organizationId: input.organizationId },
    select: { id: true, status: true, locationId: true },
  });
  if (!schedule) throw new ApiError(404, "That schedule could not be found.", "not_found");

  if (schedule.status === "PUBLISHED") {
    return { published: false, alreadyPublished: true, shifts: 0, notifications: 0 };
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.schedule.updateMany({
      where: { id: schedule.id, organizationId: input.organizationId, status: "DRAFT" },
      data: { status: "PUBLISHED", publishedAt: now },
    });
    if (claimed.count !== 1) {
      return { published: false, alreadyPublished: true, shifts: 0, notifications: 0 };
    }

    const shifts = await tx.shift.findMany({
      where: { scheduleId: schedule.id, organizationId: input.organizationId },
      select: {
        id: true,
        employeeId: true,
        businessDate: true,
        startAt: true,
        location: { select: { name: true } },
      },
    });

    await tx.shift.updateMany({
      where: { scheduleId: schedule.id, organizationId: input.organizationId, publishedAt: null },
      data: { publishedAt: now },
    });

    // One batch instead of four queries per shift: a 4,000-shift week stays at
    // a fixed query count rather than ~16,000.
    const { created: notifications } = await createNotificationsBulk(
      tx,
      shifts
        .filter((shift) => shift.startAt.getTime() >= now.getTime())
        .map((shift) => ({
          organizationId: input.organizationId,
          employeeId: shift.employeeId,
          type: NOTIFICATION_TYPES.SCHEDULE_PUBLISHED,
          title: "Schedule published",
          body: `Your schedule is published. Next shift: ${shiftSummary({
            businessDate: shift.businessDate,
            locationName: shift.location.name,
          })}.`,
          href: "/app/schedule",
          relatedEntityType: "SHIFT",
          relatedEntityId: shift.id,
          version: `publish:${schedule.id}:${shift.id}`,
        })),
    );

    return { published: true, alreadyPublished: false, shifts: shifts.length, notifications };
  });
}

/** Cancel one scheduled shift and close any open swap request for it. */
export async function cancelShift(input: { organizationId: string; shiftId: string }) {
  const shift = await prisma.shift.findFirst({
    where: { id: input.shiftId, organizationId: input.organizationId },
    include: { location: { select: { name: true } } },
  });
  if (!shift) throw new ApiError(404, "That shift could not be found.", "not_found");
  if (shift.status === SHIFT_STATUSES.CANCELLED) {
    throw new ApiError(409, "That shift is already cancelled.", "already_cancelled");
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.shift.updateMany({
      where: { id: shift.id, organizationId: input.organizationId, status: SHIFT_STATUSES.SCHEDULED },
      data: { status: SHIFT_STATUSES.CANCELLED, revision: { increment: 1 } },
    });
    if (claimed.count !== 1) {
      throw new ApiError(409, "That shift was already changed. Reload it and try again.", "revision_conflict");
    }

    const openSwaps = await tx.shiftSwapRequest.findMany({
      where: {
        organizationId: input.organizationId,
        shiftId: shift.id,
        status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] },
      },
      select: { id: true },
    });
    if (openSwaps.length > 0) {
      // Two statements for the whole set, not two per swap request.
      const completedAt = new Date();
      await tx.shiftSwapRequest.updateMany({
        where: { id: { in: openSwaps.map((row) => row.id) } },
        data: { status: SWAP_STATUSES.CANCELLED, completedAt },
      });
      await tx.shiftSwapEvent.createMany({
        data: openSwaps.map((request) => ({
          requestId: request.id,
          action: SWAP_EVENTS.CANCELLED,
          actorName: "System",
          actorRole: "SYSTEM",
          note: "The shift was cancelled.",
        })),
      });
    }

    await createNotification(tx, {
      organizationId: input.organizationId,
      employeeId: shift.employeeId,
      type: NOTIFICATION_TYPES.SHIFT_CANCELLED,
      title: "Shift cancelled",
      body: `Your shift on ${shiftSummary({
        businessDate: shift.businessDate,
        locationName: shift.location.name,
      })} was cancelled.`,
      href: "/app/schedule",
      relatedEntityType: "SHIFT",
      relatedEntityId: shift.id,
      version: `cancel:${shift.revision + 1}`,
    });

    return { id: shift.id, status: SHIFT_STATUSES.CANCELLED, cancelledSwaps: openSwaps.length };
  });
}

/** Manager list for one schedule, scoped to the caller's organization. */
export async function listScheduleShifts(input: {
  organizationId: string;
  scheduleId: string;
}) {
  const schedule = await prisma.schedule.findFirst({
    where: { id: input.scheduleId, organizationId: input.organizationId },
    include: {
      location: { select: { id: true, name: true, timezone: true } },
      shifts: {
        select: {
          id: true,
          employeeId: true,
          businessDate: true,
          startAt: true,
          endAt: true,
          breakMinutes: true,
          status: true,
          revision: true,
          availabilityStatus: true,
          availabilityNote: true,
          publishedAt: true,
          managerNotes: true,
          employeeNote: true,
          employee: { select: { firstName: true, lastName: true, employeeCode: true } },
          position: { select: { name: true } },
          department: { select: { name: true } },
        },
        orderBy: { startAt: "asc" },
      },
    },
  });
  if (!schedule) throw new ApiError(404, "That schedule could not be found.", "not_found");
  return schedule;
}
