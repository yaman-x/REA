import "server-only";

import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";

import { ApiError } from "@/lib/api";
import type { EmployeeSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_SOURCES,
  CORRECTION_EVENTS,
  CORRECTION_STATUSES,
  NOTIFICATION_TYPES,
  SHIFT_STATUSES,
  TIME_OFF_STATUSES,
} from "@/lib/domain";
import {
  attendanceExceptions,
  attendanceStatus,
  computeAttendanceMetrics,
  normalizePolicy,
  validateCorrectionTiming,
  type AttendanceMetrics,
  type BreakInput,
} from "@/lib/attendance";
import { createNotification, notifyManagers } from "@/lib/notifications";
import { addDaysISO, businessDate, formatTime, isISODate } from "@/lib/time";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MINUTE = 60_000;

export const BREAK_INCLUDE = {
  breakType: { select: { id: true, name: true, paid: true } },
} as const;

export const CORRECTION_INCLUDE = {
  events: { orderBy: { createdAt: "asc" as const } },
  attendance: {
    select: {
      id: true,
      businessDate: true,
      clockInAt: true,
      clockOutAt: true,
      breakMinutes: true,
      paidBreakMinutes: true,
      timezone: true,
    },
  },
  employee: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      employeeCode: true,
      primaryLocation: { select: { name: true } },
      position: { select: { name: true } },
      department: { select: { name: true } },
    },
  },
} as const;

export type CorrectionView = Prisma.AttendanceCorrectionGetPayload<{ include: typeof CORRECTION_INCLUDE }>;

/* ------------------------------------------------------------------ */
/* Policy, break types and notifications                              */
/* ------------------------------------------------------------------ */

/** One row per organization; created with defaults on first read. */
export async function getAttendancePolicy(organizationId: string) {
  return prisma.attendancePolicy.upsert({
    where: { organizationId },
    create: { organizationId },
    update: {},
  });
}

export async function getBreakTypes(organizationId: string) {
  return prisma.breakType.findMany({
    where: { organizationId, isActive: true },
    orderBy: [{ paid: "asc" }, { name: "asc" }],
  });
}

type NotifyInput = {
  organizationId: string;
  employeeId: string;
  type: string;
  title: string;
  body: string;
  href?: string | null;
  relatedEntityId?: string | null;
  version?: string | number;
  /** Bucket identical notifications into this window (minutes). */
  dedupeMinutes?: number;
};

/**
 * Attendance notifications go through the shared notification service so they
 * get the database dedupe key and delivery tracking. `dedupeMinutes` becomes a
 * time bucket in the dedupe version.
 */
export async function notify(client: DbClient, input: NotifyInput): Promise<boolean> {
  const window = input.dedupeMinutes ?? 0;
  const bucket = window > 0 ? Math.floor(Date.now() / (window * MINUTE)) : Date.now();
  const result = await createNotification(client, {
    organizationId: input.organizationId,
    employeeId: input.employeeId,
    type: input.type,
    title: input.title,
    body: input.body,
    href: input.href ?? "/app/attendance",
    relatedEntityType: "ATTENDANCE",
    relatedEntityId: input.relatedEntityId ?? `${input.employeeId}:${input.type}:${input.title}`,
    version: input.version ?? bucket,
  });
  return result.created;
}

function fullName(employee: { firstName: string; lastName: string }): string {
  return `${employee.firstName} ${employee.lastName}`.trim();
}

/* ------------------------------------------------------------------ */
/* Employee reads                                                      */
/* ------------------------------------------------------------------ */

const ATTENDANCE_SELECT = {
  id: true,
  organizationId: true,
  employeeId: true,
  businessDate: true,
  timezone: true,
  scheduledStartAt: true,
  scheduledEndAt: true,
  clockInAt: true,
  clockOutAt: true,
  breakMinutes: true,
  paidBreakMinutes: true,
  source: true,
  clockInNote: true,
  clockOutNote: true,
  revision: true,
  createdAt: true,
  shift: {
    select: {
      id: true,
      businessDate: true,
      timezone: true,
      startAt: true,
      endAt: true,
      status: true,
      breakMinutes: true,
      location: { select: { id: true, name: true } },
      position: { select: { name: true } },
      department: { select: { name: true } },
    },
  },
  location: { select: { id: true, name: true } },
  breaks: { include: BREAK_INCLUDE, orderBy: { startedAt: "asc" as const } },
  corrections: { orderBy: { createdAt: "desc" as const } },
} as const;

export type AttendanceRecordView = Prisma.AttendanceRecordGetPayload<{ select: typeof ATTENDANCE_SELECT }>;

export function breaksToEngine(
  breaks: { startedAt: Date; endedAt: Date | null; breakType: { paid: boolean } }[],
): BreakInput[] {
  return breaks.map((row) => ({
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    paid: row.breakType.paid,
  }));
}

export function recordMetrics(
  record: AttendanceRecordView,
  policy: Partial<ReturnType<typeof normalizePolicy>>,
  now: Date,
): AttendanceMetrics {
  return computeAttendanceMetrics({
    clockInAt: record.clockInAt,
    clockOutAt: record.clockOutAt,
    scheduledStartAt: record.scheduledStartAt,
    scheduledEndAt: record.scheduledEndAt,
    breaks: breaksToEngine(record.breaks),
    policy,
    now,
  });
}

export function recordStatus(
  record: AttendanceRecordView,
  policy: ReturnType<typeof normalizePolicy>,
  now: Date,
) {
  return attendanceStatus({
    now,
    shiftStatus: record.shift?.status ?? SHIFT_STATUSES.SCHEDULED,
    approvedTimeOff: false,
    scheduledStartAt: record.scheduledStartAt,
    scheduledEndAt: record.scheduledEndAt,
    clockInAt: record.clockInAt,
    clockOutAt: record.clockOutAt,
    hasActiveBreak: record.breaks.some((row) => row.endedAt == null),
    hasPendingCorrection: record.corrections.some((row) => row.status === CORRECTION_STATUSES.PENDING),
    hasApprovedCorrection: record.corrections.some((row) => row.status === CORRECTION_STATUSES.APPROVED),
    policy,
  });
}

/** Open session (no clock-out) for the signed-in employee, if any. */
export async function getOpenAttendance(employeeId: string, organizationId: string) {
  return prisma.attendanceRecord.findFirst({
    where: { employeeId, organizationId, clockOutAt: null },
    select: ATTENDANCE_SELECT,
    orderBy: { clockInAt: "desc" },
  });
}

/** Published, scheduled shifts the employee may clock in for right now. */
export async function getClockableShifts(session: EmployeeSession) {
  const policy = await getAttendancePolicy(session.employee.organizationId);
  const earliest = new Date(session.now.getTime() - policy.absenceAfterMinutes * MINUTE);
  const latest = new Date(session.now.getTime() + policy.earlyClockInMinutes * MINUTE);

  return prisma.shift.findMany({
    where: {
      organizationId: session.employee.organizationId,
      employeeId: session.employee.id,
      status: SHIFT_STATUSES.SCHEDULED,
      publishedAt: { not: null },
      schedule: { status: "PUBLISHED" },
      endAt: { gt: session.now },
      startAt: { gte: earliest, lte: latest },
      attendance: { none: {} },
    },
    select: {
      id: true,
      businessDate: true,
      timezone: true,
      startAt: true,
      endAt: true,
      breakMinutes: true,
      location: { select: { id: true, name: true } },
      position: { select: { name: true } },
      department: { select: { name: true } },
    },
    orderBy: { startAt: "asc" },
    take: 5,
  });
}

/** Upcoming published shifts, so the employee page can explain what is next. */
export async function getUpcomingAttendanceShifts(session: EmployeeSession, take = 5) {
  return prisma.shift.findMany({
    where: {
      organizationId: session.employee.organizationId,
      employeeId: session.employee.id,
      status: SHIFT_STATUSES.SCHEDULED,
      publishedAt: { not: null },
      schedule: { status: "PUBLISHED" },
      startAt: { gt: session.now },
    },
    select: {
      id: true,
      businessDate: true,
      timezone: true,
      startAt: true,
      endAt: true,
      location: { select: { name: true } },
      position: { select: { name: true } },
    },
    orderBy: { startAt: "asc" },
    take,
  });
}

/* ------------------------------------------------------------------ */
/* Clock actions                                                       */
/* ------------------------------------------------------------------ */

async function assertNoApprovedTimeOff(
  client: DbClient,
  employeeId: string,
  organizationId: string,
  date: string,
) {
  const leave = await client.timeOffRequest.findFirst({
    where: {
      employeeId,
      organizationId,
      status: TIME_OFF_STATUSES.APPROVED,
      startDate: { lte: date },
      endDate: { gte: date },
    },
    select: { id: true },
  });
  if (leave) {
    throw new ApiError(
      409,
      "You have approved time off on this date. Ask your manager to correct the schedule first.",
      "approved_time_off",
    );
  }
}

export async function clockIn(input: {
  session: EmployeeSession;
  shiftId: string;
  locationId?: string | null;
  note?: string | null;
}) {
  const { session } = input;
  const organizationId = session.employee.organizationId;
  const policy = await getAttendancePolicy(organizationId);

  return prisma.$transaction(async (tx) => {
    const shift = await tx.shift.findFirst({
      where: {
        id: input.shiftId,
        organizationId,
        employeeId: session.employee.id,
      },
      select: {
        id: true,
        businessDate: true,
        timezone: true,
        startAt: true,
        endAt: true,
        status: true,
        locationId: true,
        publishedAt: true,
        schedule: { select: { status: true } },
      },
    });
    if (!shift) throw new ApiError(404, "That shift could not be found.", "not_found");
    if (shift.status !== SHIFT_STATUSES.SCHEDULED) {
      throw new ApiError(409, "That shift is cancelled.", "shift_cancelled");
    }
    if (shift.publishedAt == null || shift.schedule.status !== "PUBLISHED") {
      throw new ApiError(409, "That shift is not published yet.", "schedule_locked");
    }

    const now = new Date();
    const earliest = shift.startAt.getTime() - policy.earlyClockInMinutes * MINUTE;
    if (now.getTime() < earliest) {
      throw new ApiError(
        409,
        `You can clock in from ${policy.earlyClockInMinutes} minutes before the shift starts.`,
        "too_early",
      );
    }
    if (now.getTime() > shift.endAt.getTime()) {
      throw new ApiError(409, "That shift has already ended. Submit a correction instead.", "shift_ended");
    }

    await assertNoApprovedTimeOff(tx, session.employee.id, organizationId, shift.businessDate);

    const existingForShift = await tx.attendanceRecord.findFirst({
      where: { shiftId: shift.id },
      select: { id: true },
    });
    if (existingForShift) {
      throw new ApiError(409, "You already clocked in for this shift.", "already_clocked_in");
    }

    const open = await tx.attendanceRecord.findFirst({
      where: { employeeId: session.employee.id, organizationId, clockOutAt: null },
      select: { id: true },
    });
    if (open) {
      throw new ApiError(409, "You have an open attendance session. Clock out first.", "session_open");
    }

    // Location verification: only an authorized location is accepted. GPS is
    // never requested and no location is stored when the policy is NONE.
    let locationId = shift.locationId;
    if (policy.verificationMode === "LOCATION") {
      if (!input.locationId) {
        throw new ApiError(400, "Choose your work location to clock in.", "location_required");
      }
      const allowed = await tx.employeeLocation.findFirst({
        where: { employeeId: session.employee.id, locationId: input.locationId },
        select: { id: true },
      });
      const primary = await tx.employee.findFirst({
        where: { id: session.employee.id, organizationId, primaryLocationId: input.locationId },
        select: { id: true },
      });
      if (!allowed && !primary) {
        throw new ApiError(403, "You are not assigned to that location.", "location_forbidden");
      }
      locationId = input.locationId;
    }

    // Two requests can both pass the checks above under PostgreSQL's READ
    // COMMITTED isolation (SQLite serialised them). The unique shiftId is the
    // real guard, so map that conflict to the same 409 the caller expects.
    let created;
    try {
      created = await tx.attendanceRecord.create({
        data: {
          organizationId,
          employeeId: session.employee.id,
          shiftId: shift.id,
          locationId,
          businessDate: shift.businessDate,
          timezone: shift.timezone,
          scheduledStartAt: shift.startAt,
          scheduledEndAt: shift.endAt,
          clockInAt: now,
          source: ATTENDANCE_SOURCES.WEB,
          clockInNote: input.note?.slice(0, 500) ?? null,
        },
        select: ATTENDANCE_SELECT,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "You already clocked in for this shift.", "already_clocked_in");
      }
      throw error;
    }

    await notify(tx, {
      organizationId,
      employeeId: session.employee.id,
      type: NOTIFICATION_TYPES.ATTENDANCE_CLOCK_IN,
      title: "Clocked in",
      body: `Your clock-in at ${formatTime(now, shift.timezone)} on shift ${shift.businessDate} was recorded.`,
      relatedEntityId: created.id,
      version: "clock-in",
    });

    const lateMinutes = Math.round(
      (now.getTime() - shift.startAt.getTime()) / MINUTE - policy.graceMinutes,
    );
    if (lateMinutes > 0) {
      await notifyManagers(tx, organizationId, {
        type: NOTIFICATION_TYPES.ATTENDANCE_LATE,
        title: "Late clock-in",
        body: `${fullName(session.employee)} clocked in ${lateMinutes} minute${lateMinutes === 1 ? "" : "s"} late on ${shift.businessDate}.`,
        href: "/app/manage/attendance",
        relatedEntityType: "ATTENDANCE",
        relatedEntityId: created.id,
        version: "late",
      });
    }

    return created;
  });
}

export async function clockOut(input: { session: EmployeeSession; note?: string | null }) {
  const { session } = input;
  const organizationId = session.employee.organizationId;

  return prisma.$transaction(async (tx) => {
    const open = await tx.attendanceRecord.findFirst({
      where: { employeeId: session.employee.id, organizationId, clockOutAt: null },
      select: { ...ATTENDANCE_SELECT, revision: true },
      orderBy: { clockInAt: "desc" },
    });
    if (!open) {
      throw new ApiError(409, "You have not clocked in.", "not_clocked_in");
    }

    const now = new Date();
    if (now.getTime() <= open.clockInAt.getTime()) {
      throw new ApiError(409, "The clock-out must be after the clock-in.", "invalid_clock_out");
    }

    // Close any open break at the clock-out instant so a session never keeps an
    // open break forever. Break history is preserved.
    const activeBreak = open.breaks.find((row) => row.endedAt == null) ?? null;
    if (activeBreak) {
      await tx.attendanceBreak.update({
        where: { id: activeBreak.id },
        data: { endedAt: now },
      });
    }

    const allBreaks = await tx.attendanceBreak.findMany({
      where: { attendanceId: open.id, endedAt: { not: null } },
      include: { breakType: { select: { paid: true } } },
    });
    const breakMinutes = allBreaks
      .filter((row) => !row.breakType.paid)
      .reduce((total, row) => total + Math.max(0, Math.round((row.endedAt!.getTime() - row.startedAt.getTime()) / MINUTE)), 0);
    const paidBreakMinutes = allBreaks
      .filter((row) => row.breakType.paid)
      .reduce((total, row) => total + Math.max(0, Math.round((row.endedAt!.getTime() - row.startedAt.getTime()) / MINUTE)), 0);

    const claimed = await tx.attendanceRecord.updateMany({
      where: { id: open.id, organizationId, employeeId: session.employee.id, clockOutAt: null, revision: open.revision },
      data: {
        clockOutAt: now,
        clockOutNote: input.note?.slice(0, 500) ?? null,
        breakMinutes,
        paidBreakMinutes,
        revision: { increment: 1 },
      },
    });
    if (claimed.count !== 1) {
      throw new ApiError(409, "Another clock-out already closed this session.", "already_clocked_out");
    }

    await notify(tx, {
      organizationId,
      employeeId: session.employee.id,
      type: NOTIFICATION_TYPES.ATTENDANCE_CLOCK_OUT,
      title: "Clocked out",
      body: `Your clock-out at ${formatTime(now, open.timezone)} on shift ${open.businessDate} was recorded.`,
      dedupeMinutes: 2,
    });

    return tx.attendanceRecord.findUniqueOrThrow({ where: { id: open.id }, select: ATTENDANCE_SELECT });
  });
}

export async function startBreak(input: { session: EmployeeSession; breakTypeId: string }) {
  const { session } = input;
  const organizationId = session.employee.organizationId;

  return prisma.$transaction(async (tx) => {
    const open = await tx.attendanceRecord.findFirst({
      where: { employeeId: session.employee.id, organizationId, clockOutAt: null },
      select: { ...ATTENDANCE_SELECT },
      orderBy: { clockInAt: "desc" },
    });
    if (!open) throw new ApiError(409, "Clock in before you start a break.", "not_clocked_in");

    const active = open.breaks.find((row) => row.endedAt == null);
    if (active) throw new ApiError(409, "You already have an active break.", "break_active");

    const type = await tx.breakType.findFirst({
      where: { id: input.breakTypeId, organizationId, isActive: true },
      select: { id: true, name: true, paid: true },
    });
    if (!type) throw new ApiError(404, "That break type could not be found.", "not_found");

    // Two break starts can both pass the active-break check above. The partial
    // unique index (attendanceId WHERE endedAt IS NULL) is the real guard.
    let created;
    try {
      created = await tx.attendanceBreak.create({
        data: {
          organizationId,
          attendanceId: open.id,
          breakTypeId: type.id,
          startedAt: new Date(),
        },
        include: BREAK_INCLUDE,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "You already have an active break.", "break_active");
      }
      throw error;
    }

    return { breakId: created.id, breakType: created.breakType, startedAt: created.startedAt, attendanceId: open.id };
  });
}

export async function endBreak(input: { session: EmployeeSession }) {
  const { session } = input;
  const organizationId = session.employee.organizationId;

  return prisma.$transaction(async (tx) => {
    const open = await tx.attendanceRecord.findFirst({
      where: { employeeId: session.employee.id, organizationId, clockOutAt: null },
      select: { id: true },
      orderBy: { clockInAt: "desc" },
    });
    if (!open) throw new ApiError(409, "You have not clocked in.", "not_clocked_in");

    const active = await tx.attendanceBreak.findFirst({
      where: { attendanceId: open.id, endedAt: null },
      include: BREAK_INCLUDE,
      orderBy: { startedAt: "desc" },
    });
    if (!active) throw new ApiError(409, "You do not have an active break.", "no_active_break");

    const now = new Date();
    const claimed = await tx.attendanceBreak.updateMany({
      where: { id: active.id, endedAt: null },
      data: { endedAt: now },
    });
    if (claimed.count !== 1) {
      throw new ApiError(409, "That break was already ended.", "break_already_ended");
    }

    const all = await tx.attendanceBreak.findMany({
      where: { attendanceId: open.id, endedAt: { not: null } },
      include: { breakType: { select: { paid: true } } },
    });
    const breakMinutes = all
      .filter((row) => !row.breakType.paid)
      .reduce((total, row) => total + Math.max(0, Math.round((row.endedAt!.getTime() - row.startedAt.getTime()) / MINUTE)), 0);
    const paidBreakMinutes = all
      .filter((row) => row.breakType.paid)
      .reduce((total, row) => total + Math.max(0, Math.round((row.endedAt!.getTime() - row.startedAt.getTime()) / MINUTE)), 0);
    await tx.attendanceRecord.update({
      where: { id: open.id },
      data: { breakMinutes, paidBreakMinutes, revision: { increment: 1 } },
    });

    return {
      breakId: active.id,
      breakType: active.breakType,
      startedAt: active.startedAt,
      endedAt: now,
      minutes: Math.max(0, Math.round((now.getTime() - active.startedAt.getTime()) / MINUTE)),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Corrections                                                         */
/* ------------------------------------------------------------------ */

export async function submitCorrection(input: {
  session: EmployeeSession;
  attendanceId: string;
  field: string;
  proposedValue: Date;
  reason: string;
  explanation?: string | null;
  breakId?: string | null;
  breakTypeId?: string | null;
}) {
  const { session } = input;
  const organizationId = session.employee.organizationId;

  return prisma.$transaction(async (tx) => {
    const record = await tx.attendanceRecord.findFirst({
      where: { id: input.attendanceId, organizationId, employeeId: session.employee.id },
      select: {
        id: true,
        timezone: true,
        businessDate: true,
        clockInAt: true,
        clockOutAt: true,
        breaks: { select: { id: true, startedAt: true, endedAt: true } },
      },
    });
    if (!record) throw new ApiError(404, "That attendance record could not be found.", "not_found");

    const pending = await tx.attendanceCorrection.findFirst({
      where: { attendanceId: record.id, status: CORRECTION_STATUSES.PENDING },
      select: { id: true },
    });
    if (pending) {
      throw new ApiError(409, "A correction request is already waiting for review.", "correction_pending");
    }

    let breakStartAt: Date | null = null;
    let breakEndAt: Date | null = null;
    if (input.breakId) {
      const row = record.breaks.find((item) => item.id === input.breakId);
      if (!row) throw new ApiError(404, "That break could not be found.", "not_found");
      breakStartAt = row.startedAt;
      breakEndAt = row.endedAt;
    }

    if (input.field === "BREAK_START" && !input.breakId) {
      const type = await tx.breakType.findFirst({
        where: { id: input.breakTypeId ?? "", organizationId, isActive: true },
        select: { id: true },
      });
      if (!type) throw new ApiError(400, "Choose a break type.", "validation_failed");
    }

    if (input.field === "CLOCK_OUT" && record.clockOutAt) {
      // existing clock-out can be corrected, the original value is preserved below
    }
    if (input.field === "CLOCK_IN" && !record.clockInAt) {
      throw new ApiError(400, "This record has no clock-in to correct.", "validation_failed");
    }

    const timingError = validateCorrectionTiming({
      field: input.field,
      proposedValue: input.proposedValue,
      now: new Date(),
      clockInAt: record.clockInAt,
      clockOutAt: input.field === "CLOCK_OUT" ? null : record.clockOutAt,
      breakStartAt,
      breakEndAt,
    });
    if (timingError) throw new ApiError(400, timingError, "validation_failed");

    const originalValue =
      input.field === "CLOCK_IN"
        ? record.clockInAt
        : input.field === "CLOCK_OUT"
          ? record.clockOutAt
          : input.field === "BREAK_START"
            ? breakStartAt
            : breakEndAt;

    const created = await tx.attendanceCorrection.create({
      data: {
        organizationId,
        employeeId: session.employee.id,
        attendanceId: record.id,
        field: input.field,
        breakId: input.breakId ?? null,
        breakTypeId: input.breakTypeId ?? null,
        originalValue,
        proposedValue: input.proposedValue,
        reason: input.reason,
        explanation: input.explanation?.slice(0, 500) ?? null,
      },
    });

    await tx.attendanceCorrectionEvent.create({
      data: {
        correctionId: created.id,
        action: CORRECTION_EVENTS.SUBMITTED,
        actorName: session.user.name,
        actorRole: session.user.role,
        note: created.explanation,
      },
    });

    // Tell the employee's manager, or every manager when none is assigned.
    if (session.employee.managerId) {
      await notify(tx, {
        organizationId,
        employeeId: session.employee.managerId,
        type: NOTIFICATION_TYPES.ATTENDANCE_CORRECTION,
        title: "Attendance correction submitted",
        body: `${fullName(session.employee)} asked to correct ${input.field.toLowerCase().replace("_", " ")} on ${record.businessDate}.`,
        href: "/app/manage/attendance",
        relatedEntityId: created.id,
        version: "submitted",
      });
    } else {
      await notifyManagers(tx, organizationId, {
        type: NOTIFICATION_TYPES.ATTENDANCE_CORRECTION,
        title: "Attendance correction submitted",
        body: `${fullName(session.employee)} asked to correct ${input.field.toLowerCase().replace("_", " ")} on ${record.businessDate}.`,
        href: "/app/manage/attendance",
        relatedEntityType: "ATTENDANCE",
        relatedEntityId: created.id,
        version: "submitted",
      });
    }

    return created;
  });
}

export async function reviewCorrection(input: {
  session: EmployeeSession;
  correctionId: string;
  action: "approve" | "reject";
  note?: string | null;
}) {
  const { session } = input;
  const organizationId = session.employee.organizationId;
  const reviewerName = session.user.name;

  return prisma.$transaction(async (tx) => {
    const correction = await tx.attendanceCorrection.findFirst({
      where: { id: input.correctionId, organizationId },
      include: {
        attendance: {
          select: {
            id: true,
            timezone: true,
            businessDate: true,
            clockInAt: true,
            clockOutAt: true,
            revision: true,
          },
        },
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!correction) throw new ApiError(404, "That correction request could not be found.", "not_found");
    if (correction.employeeId === session.employee.id) {
      throw new ApiError(409, "You cannot review your own correction request.", "self_review");
    }
    if (correction.status !== CORRECTION_STATUSES.PENDING) {
      throw new ApiError(409, "This correction has already been reviewed.", "already_processed");
    }

    const now = new Date();
    const claim = await tx.attendanceCorrection.updateMany({
      where: { id: correction.id, status: CORRECTION_STATUSES.PENDING },
      data: {
        status: input.action === "approve" ? CORRECTION_STATUSES.APPROVED : CORRECTION_STATUSES.REJECTED,
        reviewerId: session.user.id,
        reviewerName,
        reviewedAt: now,
        decisionNote: input.note?.slice(0, 500) ?? null,
      },
    });
    if (claim.count !== 1) {
      throw new ApiError(409, "Another manager already handled this correction.", "already_processed");
    }

    let applied = false;

    if (input.action === "approve") {
      const record = correction.attendance;

      if (correction.field === "BREAK_END") {
        if (!correction.breakId) throw new ApiError(409, "The break is missing.", "break_missing");
        const updated = await tx.attendanceBreak.updateMany({
          where: { id: correction.breakId, attendanceId: record.id, endedAt: null },
          data: { endedAt: correction.proposedValue },
        });
        if (updated.count !== 1) {
          // allow correcting an already closed break only if it is the same row
          const row = await tx.attendanceBreak.findFirst({
            where: { id: correction.breakId, attendanceId: record.id },
            select: { id: true },
          });
          if (!row) throw new ApiError(409, "The break no longer exists.", "break_missing");
          await tx.attendanceBreak.update({
            where: { id: row.id },
            data: { endedAt: correction.proposedValue },
          });
        }
      } else if (correction.field === "BREAK_START") {
        if (correction.breakId) {
          await tx.attendanceBreak.update({
            where: { id: correction.breakId },
            data: { startedAt: correction.proposedValue },
          });
        } else {
          if (!correction.breakTypeId) throw new ApiError(409, "The break type is missing.", "break_missing");
          await tx.attendanceBreak.create({
            data: {
              organizationId,
              attendanceId: record.id,
              breakTypeId: correction.breakTypeId,
              startedAt: correction.proposedValue,
              endedAt: null,
            },
          });
        }
      } else if (correction.field === "CLOCK_IN") {
        await tx.attendanceRecord.update({
          where: { id: record.id },
          data: {
            clockInAt: correction.proposedValue,
            clockInNote: `Corrected by ${reviewerName}`,
            revision: { increment: 1 },
          },
        });
      } else if (correction.field === "CLOCK_OUT") {
        await tx.attendanceRecord.update({
          where: { id: record.id },
          data: {
            clockOutAt: correction.proposedValue,
            clockOutNote: `Corrected by ${reviewerName}`,
            revision: { increment: 1 },
          },
        });
      }

      // Recalculate break totals from the persisted break rows.
      const allBreaks = await tx.attendanceBreak.findMany({
        where: { attendanceId: record.id, endedAt: { not: null } },
        include: { breakType: { select: { paid: true } } },
      });
      const unpaid = allBreaks
        .filter((row) => !row.breakType.paid)
        .reduce((total, row) => total + Math.max(0, Math.round((row.endedAt!.getTime() - row.startedAt.getTime()) / MINUTE)), 0);
      const paid = allBreaks
        .filter((row) => row.breakType.paid)
        .reduce((total, row) => total + Math.max(0, Math.round((row.endedAt!.getTime() - row.startedAt.getTime()) / MINUTE)), 0);
      await tx.attendanceRecord.update({
        where: { id: record.id },
        data: { breakMinutes: unpaid, paidBreakMinutes: paid },
      });

      applied = true;
    }

    await tx.attendanceCorrectionEvent.create({
      data: {
        correctionId: correction.id,
        action: input.action === "approve" ? CORRECTION_EVENTS.APPROVED : CORRECTION_EVENTS.REJECTED,
        actorName: reviewerName,
        actorRole: session.user.role,
        note: input.note ?? null,
      },
    });

    await notify(tx, {
      organizationId,
      employeeId: correction.employeeId,
      type: NOTIFICATION_TYPES.ATTENDANCE_CORRECTION,
      title: applied ? "Attendance correction approved" : "Attendance correction rejected",
      body: applied
        ? `Your correction for ${correction.attendance.businessDate} was approved and applied. The original value stays in the audit history.`
        : `Your correction for ${correction.attendance.businessDate} was rejected.${input.note ? ` Note: ${input.note}` : ""}`,
      relatedEntityId: correction.id,
      version: applied ? "approved" : "rejected",
    });

    return {
      correctionId: correction.id,
      status: input.action === "approve" ? CORRECTION_STATUSES.APPROVED : CORRECTION_STATUSES.REJECTED,
      applied,
      message: applied
        ? "Correction approved. The attendance record was updated and the original value is preserved in the audit trail."
        : "Correction rejected. The attendance record did not change.",
    };
  });
}

/* ------------------------------------------------------------------ */
/* Manager reads                                                       */
/* ------------------------------------------------------------------ */

export type AttendanceRow = {
  key: string;
  employee: {
    id: string;
    name: string;
    employeeCode: string;
    positionName: string | null;
    departmentName: string | null;
    locationName: string | null;
    timeZone: string;
  };
  shift: {
    id: string;
    businessDate: string;
    startAt: Date;
    endAt: Date;
    timezone: string;
    status: string;
    locationName: string;
    scheduledMinutes: number;
  } | null;
  record: {
    id: string;
    clockInAt: Date;
    clockOutAt: Date | null;
    source: string;
    revision: number;
  } | null;
  status: string;
  exceptions: ReturnType<typeof attendanceExceptions>;
  metrics: AttendanceMetrics | null;
  breaks: { id: string; typeName: string; paid: boolean; startedAt: Date; endedAt: Date | null }[];
  activeBreak: boolean;
  pendingCorrectionId: string | null;
  approvedCorrections: number;
  approvedTimeOff: boolean;
};

export type ManagerAttendanceFilters = {
  date?: string;
  from?: string;
  to?: string;
  locationId?: string;
  departmentId?: string;
  employeeId?: string;
  positionId?: string;
  status?: string;
};

async function buildRows(input: {
  session: EmployeeSession;
  date: string;
  filters: ManagerAttendanceFilters;
}): Promise<{ rows: AttendanceRow[]; policy: ReturnType<typeof normalizePolicy>; options: unknown }> {
  const { session, date, filters } = input;
  const organizationId = session.employee.organizationId;
  const policyRow = await getAttendancePolicy(organizationId);
  const policy = normalizePolicy(policyRow);
  const now = session.now;

  const shiftWhere: Prisma.ShiftWhereInput = {
    organizationId,
    businessDate: date,
    ...(filters.locationId ? { locationId: filters.locationId } : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
    ...(filters.positionId ? { positionId: filters.positionId } : {}),
  };

  const [shifts, records, leaveRows] = await Promise.all([
    prisma.shift.findMany({
      where: shiftWhere,
      select: {
        id: true,
        employeeId: true,
        businessDate: true,
        startAt: true,
        endAt: true,
        timezone: true,
        status: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            displayTimezone: true,
            position: { select: { name: true } },
            department: { select: { name: true } },
            primaryLocation: { select: { name: true, timezone: true } },
          },
        },
        location: { select: { name: true } },
        attendance: { select: { id: true } },
      },
      orderBy: { startAt: "asc" },
    }),
    prisma.attendanceRecord.findMany({
      where: {
        organizationId,
        businessDate: date,
        ...(filters.locationId ? { locationId: filters.locationId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      },
      select: ATTENDANCE_SELECT,
      orderBy: { clockInAt: "asc" },
    }),
    prisma.timeOffRequest.findMany({
      where: {
        organizationId,
        status: TIME_OFF_STATUSES.APPROVED,
        startDate: { lte: date },
        endDate: { gte: date },
      },
      select: { employeeId: true },
    }),
  ]);

  const recordByShift = new Map<string, AttendanceRecordView>();
  for (const record of records) {
    if (record.shift?.id) recordByShift.set(record.shift.id, record);
  }
  const leaveSet = new Set(leaveRows.map((row) => row.employeeId));

  const rows: AttendanceRow[] = [];

  for (const shift of shifts) {
    const record = recordByShift.get(shift.id) ?? null;
    const approvedTimeOff = leaveSet.has(shift.employeeId);
    const timezone =
      shift.employee.displayTimezone ?? shift.employee.primaryLocation?.timezone ?? shift.timezone;
    const status = record
      ? recordStatus(record, policy, now)
      : attendanceStatus({
          now,
          shiftStatus: shift.status,
          approvedTimeOff,
          scheduledStartAt: shift.startAt,
          scheduledEndAt: shift.endAt,
          clockInAt: null,
          clockOutAt: null,
          hasActiveBreak: false,
          hasPendingCorrection: false,
          hasApprovedCorrection: false,
          policy,
        });
    const metrics = record ? recordMetrics(record, policy, now) : null;
    const exceptions = attendanceExceptions({
      status,
      metrics,
      scheduledStartAt: shift.startAt,
      scheduledEndAt: shift.endAt,
      policy,
    });

    rows.push({
      key: `shift:${shift.id}`,
      employee: {
        id: shift.employeeId,
        name: fullName(shift.employee),
        employeeCode: shift.employee.employeeCode,
        positionName: shift.employee.position?.name ?? null,
        departmentName: shift.employee.department?.name ?? null,
        locationName: shift.employee.primaryLocation?.name ?? null,
        timeZone: timezone,
      },
      shift: {
        id: shift.id,
        businessDate: shift.businessDate,
        startAt: shift.startAt,
        endAt: shift.endAt,
        timezone: shift.timezone,
        status: shift.status,
        locationName: shift.location.name,
        scheduledMinutes: Math.max(0, Math.round((shift.endAt.getTime() - shift.startAt.getTime()) / MINUTE)),
      },
      record: record
        ? {
            id: record.id,
            clockInAt: record.clockInAt,
            clockOutAt: record.clockOutAt,
            source: record.source,
            revision: record.revision,
          }
        : null,
      status,
      exceptions,
      metrics,
      breaks: record
        ? record.breaks.map((row) => ({
            id: row.id,
            typeName: row.breakType.name,
            paid: row.breakType.paid,
            startedAt: row.startedAt,
            endedAt: row.endedAt,
          }))
        : [],
      activeBreak: record ? record.breaks.some((row) => row.endedAt == null) : false,
      pendingCorrectionId:
        record?.corrections.find((row) => row.status === CORRECTION_STATUSES.PENDING)?.id ?? null,
      approvedCorrections: record
        ? record.corrections.filter((row) => row.status === CORRECTION_STATUSES.APPROVED).length
        : 0,
      approvedTimeOff,
    });
  }

  // Attendance sessions with no linked shift (imported or corrected records).
  for (const record of records) {
    if (record.shift) continue;
    const status = recordStatus(record, policy, now);
    if (record.employeeId && filters.employeeId && record.employeeId !== filters.employeeId) continue;
    if (!record.shift && filters.departmentId) continue;
    const metrics = recordMetrics(record, policy, now);
    rows.push({
      key: `record:${record.id}`,
      employee: {
        id: record.employeeId,
        name: "Imported record",
        employeeCode: "",
        positionName: null,
        departmentName: null,
        locationName: record.location?.name ?? null,
        timeZone: record.timezone,
      },
      shift: null,
      record: {
        id: record.id,
        clockInAt: record.clockInAt,
        clockOutAt: record.clockOutAt,
        source: record.source,
        revision: record.revision,
      },
      status,
      exceptions: attendanceExceptions({
        status,
        metrics,
        scheduledStartAt: null,
        scheduledEndAt: null,
        policy,
      }),
      metrics,
      breaks: record.breaks.map((row) => ({
        id: row.id,
        typeName: row.breakType.name,
        paid: row.breakType.paid,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
      })),
      activeBreak: record.breaks.some((row) => row.endedAt == null),
      pendingCorrectionId:
        record.corrections.find((row) => row.status === CORRECTION_STATUSES.PENDING)?.id ?? null,
      approvedCorrections: record.corrections.filter((row) => row.status === CORRECTION_STATUSES.APPROVED).length,
      approvedTimeOff: false,
    });
  }

  const filtered = filters.status ? rows.filter((row) => row.status === filters.status) : rows;

  return { rows: filtered, policy, options: {} };
}

export async function getManagerAttendanceBoard(session: EmployeeSession, filters: ManagerAttendanceFilters) {
  const organizationId = session.employee.organizationId;
  const date = filters.date && isISODate(filters.date) ? filters.date : session.today;
  const { rows, policy } = await buildRows({ session, date, filters });

  const [locations, departments, positions, employees, correctionCount, breakTypes] = await Promise.all([
    prisma.location.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.position.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.employee.findMany({
      where: { organizationId, status: { not: "TERMINATED" } },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    prisma.attendanceCorrection.count({ where: { organizationId, status: CORRECTION_STATUSES.PENDING } }),
    getBreakTypes(organizationId),
  ]);

  const summary = {
    scheduled: rows.filter((row) => row.shift && row.status !== ATTENDANCE_STATUSES.CANCELLED).length,
    working: rows.filter((row) => row.status === ATTENDANCE_STATUSES.WORKING || row.status === ATTENDANCE_STATUSES.ON_TIME)
      .length,
    onBreak: rows.filter((row) => row.status === ATTENDANCE_STATUSES.ON_BREAK).length,
    notClockedIn: rows.filter((row) => row.status === ATTENDANCE_STATUSES.NOT_CLOCKED_IN).length,
    late: rows.filter((row) => row.status === ATTENDANCE_STATUSES.LATE).length,
    missingClockOut: rows.filter((row) => row.status === ATTENDANCE_STATUSES.MISSING_CLOCK_OUT).length,
    missedClockIn: rows.filter((row) => row.status === ATTENDANCE_STATUSES.MISSED_CLOCK_IN).length,
    absent: rows.filter((row) => row.status === ATTENDANCE_STATUSES.ABSENT).length,
    completed: rows.filter(
      (row) =>
        row.status === ATTENDANCE_STATUSES.CLOCKED_OUT ||
        row.status === ATTENDANCE_STATUSES.EARLY_DEPARTURE ||
        row.status === ATTENDANCE_STATUSES.CORRECTED ||
        row.status === ATTENDANCE_STATUSES.PENDING_CORRECTION,
    ).length,
    exceptions: rows.filter((row) => row.exceptions.length > 0 || row.pendingCorrectionId).length,
    pendingCorrections: correctionCount,
  };

  return {
    date,
    policy,
    summary,
    rows,
    exceptions: rows.filter((row) => row.exceptions.length > 0 || row.pendingCorrectionId),
    options: { locations, departments, positions, employees, breakTypes },
    filters: { ...filters, date },
  };
}

/**
 * Send the exception alerts a manager would otherwise have to chase: a missed
 * clock-in or a missing clock-out for today. Dedupe stops a repeated click from
 * filling an inbox. Only called after the manager explicitly asks for it, so no
 * background job or external service is needed.
 */
export async function sendAttendanceAlerts(session: EmployeeSession) {
  const organizationId = session.employee.organizationId;
  const { rows } = await buildRows({ session, date: session.today, filters: {} });
  const targets = rows.filter(
    (row) =>
      row.status === ATTENDANCE_STATUSES.MISSED_CLOCK_IN ||
      row.status === ATTENDANCE_STATUSES.MISSING_CLOCK_OUT,
  );

  let notified = 0;
  for (const row of targets) {
    const missingOut = row.status === ATTENDANCE_STATUSES.MISSING_CLOCK_OUT;
    const sent = await notify(prisma, {
      organizationId,
      employeeId: row.employee.id,
      type: NOTIFICATION_TYPES.ATTENDANCE_EXCEPTION,
      title: missingOut ? "Missing clock-out" : "Missed clock-in",
      body: missingOut
        ? `Your session on ${row.shift?.businessDate ?? row.record?.clockInAt.toISOString().slice(0, 10)} is still open. Clock out or ask your manager for a correction.`
        : `No clock-in was recorded for your shift on ${row.shift?.businessDate ?? session.today}. Ask your manager for a correction if you worked.`,
      href: "/app/attendance",
      dedupeMinutes: 720,
    });
    if (sent) notified += 1;
  }

  const summarySent = await notify(prisma, {
    organizationId,
    employeeId: session.employee.id,
    type: NOTIFICATION_TYPES.ATTENDANCE_EXCEPTION,
    title: "Attendance exceptions need review",
    body: `${targets.length} missed clock-in or missing clock-out exception${targets.length === 1 ? "" : "s"} on ${session.today}.`,
    href: "/app/manage/attendance",
    dedupeMinutes: 60,
  });

  return {
    date: session.today,
    exceptions: targets.length,
    notified,
    summarySent,
    message:
      targets.length === 0
        ? "No missed clock-in or missing clock-out exceptions today."
        : `${notified} employee alert${notified === 1 ? "" : "s"} sent. Repeated alerts are suppressed.`,
  };
}

export async function getManagerAttendanceDetail(session: EmployeeSession, recordId: string) {
  const organizationId = session.employee.organizationId;
  const record = await prisma.attendanceRecord.findFirst({
    where: { id: recordId, organizationId },
    select: {
      ...ATTENDANCE_SELECT,
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          email: true,
          displayTimezone: true,
          position: { select: { name: true } },
          department: { select: { name: true } },
          primaryLocation: { select: { name: true, timezone: true } },
        },
      },
    },
  });
  if (!record) throw new ApiError(404, "That attendance record could not be found.", "not_found");

  const policy = normalizePolicy(await getAttendancePolicy(organizationId));
  const metrics = recordMetrics(record, policy, session.now);
  const status = recordStatus(record, policy, session.now);
  const corrections = await prisma.attendanceCorrection.findMany({
    where: { attendanceId: record.id, organizationId },
    include: CORRECTION_INCLUDE,
    orderBy: { createdAt: "desc" },
  });

  return {
    record,
    metrics,
    status,
    exceptions: attendanceExceptions({
      status,
      metrics,
      scheduledStartAt: record.scheduledStartAt,
      scheduledEndAt: record.scheduledEndAt,
      policy,
    }),
    corrections,
    policy,
  };
}

export async function getManagerCorrectionQueue(session: EmployeeSession, status = "PENDING") {
  const organizationId = session.employee.organizationId;
  const rows = await prisma.attendanceCorrection.findMany({
    where: {
      organizationId,
      ...(status === "all" ? {} : { status }),
    },
    include: CORRECTION_INCLUDE,
    orderBy: { createdAt: "asc" },
    take: 100,
  });

  const counts = await prisma.attendanceCorrection.groupBy({
    by: ["status"],
    where: { organizationId },
    _count: { _all: true },
  });
  const countByStatus = new Map(counts.map((row) => [row.status, row._count._all]));

  return {
    rows,
    status,
    counts: {
      pending: countByStatus.get(CORRECTION_STATUSES.PENDING) ?? 0,
      approved: countByStatus.get(CORRECTION_STATUSES.APPROVED) ?? 0,
      rejected: countByStatus.get(CORRECTION_STATUSES.REJECTED) ?? 0,
    },
  };
}

export type AttendanceReportDay = {
  date: string;
  scheduled: number;
  sessions: number;
  workedMinutes: number;
  breakMinutes: number;
  paidBreakMinutes: number;
  late: number;
  early: number;
  absent: number;
  missedClockIn: number;
  missingClockOut: number;
};

export type AttendanceReportRow = {
  date: string;
  employeeName: string;
  employeeCode: string;
  locationName: string;
  departmentName: string;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  status: string;
  workedMinutes: number;
  unpaidBreakMinutes: number;
  paidBreakMinutes: number;
  scheduledMinutes: number | null;
  differenceMinutes: number | null;
};

/** Attendance report over a business-date range. Uses stored records only. */
export async function getAttendanceReport(
  session: EmployeeSession,
  filters: ManagerAttendanceFilters & { from: string; to: string },
) {
  const organizationId = session.employee.organizationId;
  const policy = normalizePolicy(await getAttendancePolicy(organizationId));

  const shifts = await prisma.shift.findMany({
    where: {
      organizationId,
      businessDate: { gte: filters.from, lte: filters.to },
      ...(filters.locationId ? { locationId: filters.locationId } : {}),
      ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
      ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      ...(filters.positionId ? { positionId: filters.positionId } : {}),
    },
    select: {
      id: true,
      employeeId: true,
      businessDate: true,
      startAt: true,
      endAt: true,
      timezone: true,
      status: true,
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          displayTimezone: true,
          primaryLocation: { select: { name: true, timezone: true } },
          department: { select: { name: true } },
        },
      },
      location: { select: { name: true } },
      attendance: {
        select: {
          id: true,
          employeeId: true,
          businessDate: true,
          timezone: true,
          scheduledStartAt: true,
          scheduledEndAt: true,
          clockInAt: true,
          clockOutAt: true,
          breakMinutes: true,
          paidBreakMinutes: true,
          source: true,
          clockInNote: true,
          clockOutNote: true,
          revision: true,
          createdAt: true,
          shift: { select: ATTENDANCE_SELECT.shift.select },
          location: { select: { id: true, name: true } },
          breaks: { include: BREAK_INCLUDE, orderBy: { startedAt: "asc" } },
          corrections: { orderBy: { createdAt: "desc" } },
        },
      },
    },
    orderBy: [{ businessDate: "asc" }, { startAt: "asc" }],
    take: 1500,
  });

  const leave = await prisma.timeOffRequest.findMany({
    where: {
      organizationId,
      status: TIME_OFF_STATUSES.APPROVED,
      startDate: { lte: filters.to },
      endDate: { gte: filters.from },
    },
    select: { employeeId: true, startDate: true, endDate: true },
  });

  const rows: AttendanceReportRow[] = [];
  for (const shift of shifts) {
    const record = (shift.attendance[0] ?? null) as AttendanceRecordView | null;
    const onLeave = leave.some(
      (row) =>
        row.employeeId === shift.employeeId &&
        row.startDate <= shift.businessDate &&
        row.endDate >= shift.businessDate,
    );
    const status = record
      ? recordStatus(record, policy, session.now)
      : attendanceStatus({
          now: session.now,
          shiftStatus: shift.status,
          approvedTimeOff: onLeave,
          scheduledStartAt: shift.startAt,
          scheduledEndAt: shift.endAt,
          clockInAt: null,
          clockOutAt: null,
          hasActiveBreak: false,
          hasPendingCorrection: false,
          hasApprovedCorrection: false,
          policy,
        });
    const metrics = record ? recordMetrics(record, policy, session.now) : null;
    rows.push({
      date: shift.businessDate,
      employeeName: fullName(shift.employee),
      employeeCode: shift.employee.employeeCode,
      locationName: shift.location.name,
      departmentName: shift.employee.department?.name ?? "",
      scheduledStartAt: shift.startAt,
      scheduledEndAt: shift.endAt,
      clockInAt: record?.clockInAt ?? null,
      clockOutAt: record?.clockOutAt ?? null,
      status,
      workedMinutes: metrics?.workedMinutes ?? 0,
      unpaidBreakMinutes: metrics?.unpaidBreakMinutes ?? 0,
      paidBreakMinutes: metrics?.paidBreakMinutes ?? 0,
      scheduledMinutes: metrics?.scheduledMinutes ?? null,
      differenceMinutes: metrics?.differenceMinutes ?? null,
    });
  }

  const byDate = new Map<string, AttendanceReportDay>();
  for (const row of rows) {
    const entry =
      byDate.get(row.date) ??
      {
        date: row.date,
        scheduled: 0,
        sessions: 0,
        workedMinutes: 0,
        breakMinutes: 0,
        paidBreakMinutes: 0,
        late: 0,
        early: 0,
        absent: 0,
        missedClockIn: 0,
        missingClockOut: 0,
      };
    entry.scheduled += 1;
    if (row.clockInAt) entry.sessions += 1;
    entry.workedMinutes += row.workedMinutes;
    entry.breakMinutes += row.unpaidBreakMinutes;
    entry.paidBreakMinutes += row.paidBreakMinutes;
    if (row.status === ATTENDANCE_STATUSES.LATE) entry.late += 1;
    if (row.status === ATTENDANCE_STATUSES.EARLY_DEPARTURE) entry.early += 1;
    if (row.status === ATTENDANCE_STATUSES.ABSENT) entry.absent += 1;
    if (row.status === ATTENDANCE_STATUSES.MISSED_CLOCK_IN) entry.missedClockIn += 1;
    if (row.status === ATTENDANCE_STATUSES.MISSING_CLOCK_OUT) entry.missingClockOut += 1;
    byDate.set(row.date, entry);
  }

  return {
    from: filters.from,
    to: filters.to,
    rows,
    days: Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)),
    totals: {
      shifts: rows.length,
      sessions: rows.filter((row) => row.clockInAt).length,
      workedMinutes: rows.reduce((total, row) => total + row.workedMinutes, 0),
      unpaidBreakMinutes: rows.reduce((total, row) => total + row.unpaidBreakMinutes, 0),
      paidBreakMinutes: rows.reduce((total, row) => total + row.paidBreakMinutes, 0),
      late: rows.filter((row) => row.status === ATTENDANCE_STATUSES.LATE).length,
      early: rows.filter((row) => row.status === ATTENDANCE_STATUSES.EARLY_DEPARTURE).length,
      absent: rows.filter((row) => row.status === ATTENDANCE_STATUSES.ABSENT).length,
    },
  };
}

/** Compact attendance summary for the employee dashboard. */
export async function getDashboardAttendance(session: EmployeeSession) {
  const policyRowValue = await getAttendancePolicy(session.employee.organizationId);
  const policy = normalizePolicy(policyRowValue);
  const [openRecord, clockable, breakTypes] = await Promise.all([
    getOpenAttendance(session.employee.id, session.employee.organizationId),
    getClockableShifts(session),
    getBreakTypes(session.employee.organizationId),
  ]);

  return {
    policy,
    openRecord,
    openStatus: openRecord ? recordStatus(openRecord, policy, session.now) : null,
    openMetrics: openRecord ? recordMetrics(openRecord, policy, session.now) : null,
    clockable,
    breakTypes,
  };
}

/**
 * Everything the employee attendance page needs: the open session, shifts that
 * may be clocked in now, history with server-calculated metrics and the
 * employee's own correction requests.
 */
export async function getEmployeeAttendancePageData(session: EmployeeSession) {
  const organizationId = session.employee.organizationId;
  const policyRowValue = await getAttendancePolicy(organizationId);
  const policy = normalizePolicy(policyRowValue);
  const since = addDaysISO(session.today, -90);

  const [openRecord, clockable, upcoming, records, breakTypes, corrections] = await Promise.all([
    getOpenAttendance(session.employee.id, organizationId),
    getClockableShifts(session),
    getUpcomingAttendanceShifts(session),
    prisma.attendanceRecord.findMany({
      where: {
        organizationId,
        employeeId: session.employee.id,
        businessDate: { gte: since },
      },
      select: ATTENDANCE_SELECT,
      orderBy: { clockInAt: "desc" },
      take: 60,
    }),
    getBreakTypes(organizationId),
    prisma.attendanceCorrection.findMany({
      where: { organizationId, employeeId: session.employee.id },
      include: CORRECTION_INCLUDE,
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);

  const history = records.map((record) => {
    const metrics = recordMetrics(record, policy, session.now);
    return {
      record,
      metrics,
      status: recordStatus(record, policy, session.now),
      exceptions: attendanceExceptions({
        status: recordStatus(record, policy, session.now),
        metrics,
        scheduledStartAt: record.scheduledStartAt,
        scheduledEndAt: record.scheduledEndAt,
        policy,
      }),
    };
  });

  const last30 = history.filter((row) => row.record.businessDate >= addDaysISO(session.today, -30));

  return {
    policy,
    breakTypes,
    openRecord,
    openMetrics: openRecord ? recordMetrics(openRecord, policy, session.now) : null,
    openStatus: openRecord ? recordStatus(openRecord, policy, session.now) : null,
    clockable,
    upcoming,
    history,
    corrections,
    pendingCorrections: corrections.filter((row) => row.status === CORRECTION_STATUSES.PENDING),
    summary: {
      sessions: last30.filter((row) => row.record.clockOutAt).length,
      workedMinutes: last30.reduce((total, row) => total + (row.record.clockOutAt ? row.metrics.workedMinutes : 0), 0),
      late: last30.filter((row) => row.status === ATTENDANCE_STATUSES.LATE).length,
      early: last30.filter((row) => row.status === ATTENDANCE_STATUSES.EARLY_DEPARTURE).length,
      missingPunches: last30.filter((row) => row.record.clockOutAt == null).length,
    },
  };
}

export function defaultReportRange(today: string): { from: string; to: string } {
  return { from: addDaysISO(today, -6), to: today };
}

/** Business date of "now" in the employee's display zone, used by seeding/tests. */
export function employeeBusinessDate(now: Date, timeZone: string): string {
  return businessDate(now, timeZone);
}
