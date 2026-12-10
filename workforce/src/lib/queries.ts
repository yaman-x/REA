import "server-only";

import type { EmployeeSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";

import {
  AVAILABILITY_ENFORCEMENT,
  SHIFT_STATUSES,
  TIME_OFF_STATUSES,
  SWAP_STATUSES,
} from "@/lib/domain";
import {
  decideShiftAssignment,
  evaluateShiftAvailability,
  type AvailabilityConflict,
} from "@/lib/scheduling";
import { getVisibleAnnouncements } from "@/lib/notifications";
import {
  getEligibleColleagues,
  getManagerSwapDetail,
  getSwappableShifts,
  getSwapRequestDetail,
} from "@/lib/swap-service";
import {
  addDaysISO,
  businessDate,
  endOfMonthISO,
  monthGridISO,
  monthOf,
  paidMinutes,
  startOfWeekISO,
  weekDatesISO,
} from "@/lib/time";

/**
 * Employees only ever see their own shifts, and only once a manager has
 * published the schedule. `managerNotes` is deliberately never selected.
 */
export const SHIFT_SELECT = {
  id: true,
  businessDate: true,
  timezone: true,
  startAt: true,
  endAt: true,
  breakMinutes: true,
  status: true,
  employeeNote: true,
  publishedAt: true,
  location: { select: { id: true, name: true, address: true, timezone: true } },
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true, color: true } },
} as const;

export type ShiftRecord = {
  id: string;
  businessDate: string;
  timezone: string;
  startAt: Date;
  endAt: Date;
  breakMinutes: number;
  status: string;
  employeeNote: string | null;
  publishedAt: Date | null;
  location: { id: string; name: string; address: string | null; timezone: string };
  department: { id: string; name: string } | null;
  position: { id: string; name: string; color: string } | null;
};

function visibleShiftWhere(session: EmployeeSession) {
  return {
    employeeId: session.employee.id,
    organizationId: session.employee.organizationId,
    publishedAt: { not: null },
    schedule: { status: "PUBLISHED" },
  };
}

export async function getShiftsInRange(
  session: EmployeeSession,
  from: string,
  to: string,
): Promise<ShiftRecord[]> {
  return prisma.shift.findMany({
    where: {
      ...visibleShiftWhere(session),
      businessDate: { gte: from, lte: to },
    },
    select: SHIFT_SELECT,
    orderBy: [{ startAt: "asc" }],
  });
}

export async function getShiftById(session: EmployeeSession, shiftId: string) {
  const shift = await prisma.shift.findFirst({
    where: { ...visibleShiftWhere(session), id: shiftId },
    select: SHIFT_SELECT,
  });
  return shift;
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;

export async function getDashboardData(session: EmployeeSession) {
  const { employee, now, today } = session;
  const weekStart = startOfWeekISO(today);
  const weekEnd = addDaysISO(weekStart, 6);

  const horizonEnd = addDaysISO(today, 45);

  const [upcomingShifts, todayShifts, weekShifts, announcements, pendingTimeOff, pendingSwaps, unreadNotifications] =
    await Promise.all([
      prisma.shift.findMany({
        where: {
          ...visibleShiftWhere(session),
          status: SHIFT_STATUSES.SCHEDULED,
          startAt: { gte: now },
        },
        select: SHIFT_SELECT,
        orderBy: { startAt: "asc" },
        take: 5,
      }),
      prisma.shift.findMany({
        where: { ...visibleShiftWhere(session), businessDate: today },
        select: SHIFT_SELECT,
        orderBy: { startAt: "asc" },
      }),
      prisma.shift.findMany({
        where: {
          ...visibleShiftWhere(session),
          businessDate: { gte: weekStart, lte: weekEnd },
        },
        select: SHIFT_SELECT,
        orderBy: { startAt: "asc" },
      }),
      getVisibleAnnouncements(session).then((rows) => rows.slice(0, 3)),
      prisma.timeOffRequest.findMany({
        where: { employeeId: employee.id, status: TIME_OFF_STATUSES.PENDING },
        include: { type: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.shiftSwapRequest.findMany({
        where: {
          organizationId: employee.organizationId,
          status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] },
          OR: [{ requesterEmployeeId: employee.id }, { replacementEmployeeId: employee.id }],
        },
        select: { id: true, status: true, requesterEmployeeId: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.notification.count({
        where: { employeeId: employee.id, readAt: null, deliveryStatus: { not: "FAILED" } },
      }),
    ]);

  // Upcoming scheduled dates, used to find the next day off without a huge query.
  const upcomingDates = await prisma.shift.findMany({
    where: {
      ...visibleShiftWhere(session),
      status: SHIFT_STATUSES.SCHEDULED,
      businessDate: { gte: today, lte: horizonEnd },
    },
    select: { businessDate: true },
    distinct: ["businessDate"],
  });
  const workingDates = new Set(upcomingDates.map((row) => row.businessDate));

  let nextDayOff: string | null = null;
  for (let i = 1; i <= 30; i += 1) {
    const candidate = addDaysISO(today, i);
    if (!workingDates.has(candidate)) {
      nextDayOff = candidate;
      break;
    }
  }

  const scheduledWeek = weekShifts.filter((shift) => shift.status !== SHIFT_STATUSES.CANCELLED);
  const weekMinutes = scheduledWeek.reduce(
    (total, shift) => total + paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes),
    0,
  );
  const weekWorkingDates = Array.from(new Set(scheduledWeek.map((shift) => shift.businessDate))).sort();

  const nextShift = upcomingShifts[0] ?? null;

  return {
    now,
    today,
    weekStart,
    weekEnd,
    nextShift,
    todayShifts,
    upcomingShifts,
    week: {
      shiftCount: scheduledWeek.length,
      minutes: weekMinutes,
      workingDays: weekWorkingDates.length,
      workingDates: weekWorkingDates,
      dates: weekDatesISO(weekStart),
    },
    nextDayOff,
    announcements,
    pendingTimeOff,
    pendingSwaps,
    unreadNotifications,
    swapSummary: await getSwapSummary(session),
  };
}

/* ------------------------------------------------------------------ */
/* Schedule                                                            */
/* ------------------------------------------------------------------ */

export async function getScheduleData(
  session: EmployeeSession,
  view: "week" | "month" | "day" | "list",
  anchorDate: string,
) {
  if (view === "week") {
    const weekStart = startOfWeekISO(anchorDate);
    const shifts = await getShiftsInRange(session, weekStart, addDaysISO(weekStart, 6));
    return {
      view,
      anchorDate,
      weekStart,
      weekEnd: addDaysISO(weekStart, 6),
      shifts,
      dates: weekDatesISO(weekStart),
    };
  }

  if (view === "month") {
    const { year, monthIndex } = monthOf(anchorDate);
    const monthStart = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`;
    const monthEnd = endOfMonthISO(year, monthIndex);
    const grid = monthGridISO(anchorDate);
    const rangeStart = grid[0][0];
    const rangeEnd = grid[5][6];
    const shifts = await getShiftsInRange(session, rangeStart, rangeEnd);
    return {
      view,
      anchorDate,
      monthStart,
      monthEnd,
      monthLabel: monthStart,
      grid,
      rangeStart,
      rangeEnd,
      shifts,
      dates: [],
      weekStart: rangeStart,
      weekEnd: rangeEnd,
    };
  }

  if (view === "day") {
    const shifts = await getShiftsInRange(session, anchorDate, anchorDate);
    return {
      view,
      anchorDate,
      weekStart: anchorDate,
      weekEnd: anchorDate,
      shifts,
      dates: [anchorDate],
    };
  }

  const from = session.today;
  const to = addDaysISO(from, 60);
  const shifts = await getShiftsInRange(session, from, to);
  return {
    view,
    anchorDate,
    weekStart: from,
    weekEnd: to,
    shifts: shifts.filter((shift) => shift.status === SHIFT_STATUSES.SCHEDULED),
    dates: [],
  };
}

export function groupShiftsByDate(shifts: ShiftRecord[]): Map<string, ShiftRecord[]> {
  const map = new Map<string, ShiftRecord[]>();
  for (const shift of shifts) {
    const list = map.get(shift.businessDate);
    if (list) list.push(shift);
    else map.set(shift.businessDate, [shift]);
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* Shift history                                                       */
/* ------------------------------------------------------------------ */

export type ShiftHistoryScope = "all" | "upcoming" | "completed" | "cancelled";

export async function getShiftHistory(
  session: EmployeeSession,
  options: { scope: ShiftHistoryScope; from?: string; to?: string; page: number; perPage: number },
) {
  const { scope, from, to, page, perPage } = options;
  const now = session.now;

  const where: Prisma.ShiftWhereInput = {
    ...visibleShiftWhere(session),
    ...(from || to
      ? {
          businessDate: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {}),
  };

  if (scope === "upcoming") {
    where.status = SHIFT_STATUSES.SCHEDULED;
    where.endAt = { gt: now };
  } else if (scope === "completed") {
    where.status = SHIFT_STATUSES.SCHEDULED;
    where.endAt = { lte: now };
  } else if (scope === "cancelled") {
    where.status = SHIFT_STATUSES.CANCELLED;
  }

  const orderBy =
    scope === "upcoming" ? { startAt: "asc" as const } : { startAt: "desc" as const };

  const [rows, total] = await Promise.all([
    prisma.shift.findMany({
      where,
      select: SHIFT_SELECT,
      orderBy,
      skip: (page - 1) * perPage,
      take: perPage,
    }),
    prisma.shift.count({ where }),
  ]);

  return { rows, total, page, perPage, pageCount: Math.max(1, Math.ceil(total / perPage)) };
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

export async function getNotifications(
  session: EmployeeSession,
  options: {
    filter: "all" | "unread";
    page: number;
    perPage: number;
    type?: string;
    from?: string;
    to?: string;
  },
) {
  const where = {
    employeeId: session.employee.id,
    organizationId: session.employee.organizationId,
    // A failed delivery never reached the employee; managers see it instead.
    deliveryStatus: { not: "FAILED" },
    ...(options.filter === "unread" ? { readAt: null } : {}),
    ...(options.type && options.type !== "ALL" ? { type: options.type } : {}),
    ...(options.from || options.to
      ? {
          createdAt: {
            ...(options.from ? { gte: new Date(`${options.from}T00:00:00.000Z`) } : {}),
            ...(options.to ? { lte: new Date(`${options.to}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
  };
  const [rows, total, unread] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (options.page - 1) * options.perPage,
      take: options.perPage,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({
      where: { employeeId: session.employee.id, readAt: null, deliveryStatus: { not: "FAILED" } },
    }),
  ]);
  return {
    rows,
    total,
    unread,
    page: options.page,
    pageCount: Math.max(1, Math.ceil(total / options.perPage)),
  };
}

export async function getUnreadNotificationCount(session: EmployeeSession): Promise<number> {
  return prisma.notification.count({
    where: { employeeId: session.employee.id, readAt: null, deliveryStatus: { not: "FAILED" } },
  });
}

/* ------------------------------------------------------------------ */
/* Time off                                                            */
/* ------------------------------------------------------------------ */

export async function getTimeOffData(session: EmployeeSession) {
  const [types, requests] = await Promise.all([
    prisma.timeOffType.findMany({
      where: { organizationId: session.employee.organizationId },
      orderBy: { name: "asc" },
    }),
    prisma.timeOffRequest.findMany({
      where: { employeeId: session.employee.id },
      include: {
        type: { select: { name: true, color: true } },
        events: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  const pending = requests.filter((row) => row.status === TIME_OFF_STATUSES.PENDING);
  const upcomingApproved = requests.filter(
    (row) => row.status === TIME_OFF_STATUSES.APPROVED && row.endDate >= session.today,
  );

  return { types, requests, pending, upcomingApproved };
}

/* ------------------------------------------------------------------ */
/* Shift swaps                                                         */
/* ------------------------------------------------------------------ */

export async function getSwapData(session: EmployeeSession) {
  const employeeId = session.employee.id;
  const organizationId = session.employee.organizationId;

  const [records, availableIds, myUpcoming] = await Promise.all([
    prisma.shiftSwapRequest.findMany({
      where: {
        organizationId,
        OR: [{ requesterEmployeeId: employeeId }, { replacementEmployeeId: employeeId }],
      },
      select: { id: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.shiftSwapRequest.findMany({
      where: {
        organizationId,
        status: SWAP_STATUSES.PENDING,
        replacementEmployeeId: null,
        requesterEmployeeId: { not: employeeId },
        ...(session.locationIds.length ? {} : { id: "__none__" }),
        shift: {
          ...(session.locationIds.length ? { locationId: { in: session.locationIds } } : {}),
          status: SHIFT_STATUSES.SCHEDULED,
          startAt: { gt: session.now },
          publishedAt: { not: null },
          schedule: { status: "PUBLISHED" },
        },
      },
      select: { id: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    getSwappableShifts(organizationId, employeeId, session.now),
  ]);

  const details = (
    await Promise.all(
      records.map((row) =>
        getSwapRequestDetail(row.id, organizationId, session.organizationTimezone),
      ),
    )
  ).filter((row): row is NonNullable<typeof row> => row != null);

  const available = (
    await Promise.all(
      availableIds.map((row) =>
        getSwapRequestDetail(row.id, organizationId, session.organizationTimezone),
      ),
    )
  ).filter((row): row is NonNullable<typeof row> => row != null);

  const sent = details.filter((row) => row.requester.id === employeeId);
  const received = details.filter((row) => row.replacement?.id === employeeId);

  return {
    myUpcoming,
    sent,
    received,
    available,
    completed: details.filter((row) => row.status === SWAP_STATUSES.APPROVED),
    rejected: details.filter((row) => row.status === SWAP_STATUSES.REJECTED),
    cancelled: details.filter((row) => row.status === SWAP_STATUSES.CANCELLED),
    awaitingManager: details.filter((row) => row.status === SWAP_STATUSES.ACCEPTED),
    counts: {
      sent: sent.length,
      received: received.filter((row) => row.status === SWAP_STATUSES.PENDING).length,
      available: available.length,
      completed: details.filter((row) => row.status === SWAP_STATUSES.APPROVED).length,
      open: details.filter((row) =>
        ([SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] as string[]).includes(row.status),
      ).length,
    },
  };
}

export async function getSwapSummary(session: EmployeeSession) {
  const employeeId = session.employee.id;
  const organizationId = session.employee.organizationId;
  const [received, awaiting, completed, available] = await Promise.all([
    prisma.shiftSwapRequest.count({
      where: {
        organizationId,
        replacementEmployeeId: employeeId,
        status: SWAP_STATUSES.PENDING,
      },
    }),
    prisma.shiftSwapRequest.count({
      where: {
        organizationId,
        status: SWAP_STATUSES.ACCEPTED,
        OR: [{ requesterEmployeeId: employeeId }, { replacementEmployeeId: employeeId }],
      },
    }),
    prisma.shiftSwapRequest.count({
      where: {
        organizationId,
        status: SWAP_STATUSES.APPROVED,
        OR: [{ requesterEmployeeId: employeeId }, { replacementEmployeeId: employeeId }],
      },
    }),
    prisma.shiftSwapRequest.count({
      where: {
        organizationId,
        status: SWAP_STATUSES.PENDING,
        replacementEmployeeId: null,
        requesterEmployeeId: { not: employeeId },
        ...(session.locationIds.length ? {} : { id: "__none__" }),
        shift: {
          ...(session.locationIds.length ? { locationId: { in: session.locationIds } } : {}),
          status: SHIFT_STATUSES.SCHEDULED,
          startAt: { gt: session.now },
        },
      },
    }),
  ]);
  return { received, awaiting, completed, available };
}

/** Options shown on the create-swap screen. */
export async function getSwapCreateData(session: EmployeeSession, shiftId: string) {
  const shifts = await getSwappableShifts(
    session.employee.organizationId,
    session.employee.id,
    session.now,
  );
  const shift = shifts.find((row) => row.id === shiftId) ?? null;
  if (!shift) return null;
  const options = await getEligibleColleagues({
    organizationId: session.employee.organizationId,
    organizationTimezone: session.organizationTimezone,
    offeredShiftId: shift.id,
    requesterEmployeeId: session.employee.id,
  });
  return { shift, colleagues: options.colleagues, allShifts: shifts };
}

/** Published, upcoming shifts a manager can cover through a replacement. */
export async function getManagerReplacementOptions(session: EmployeeSession) {
  return prisma.shift.findMany({
    where: {
      organizationId: session.employee.organizationId,
      status: SHIFT_STATUSES.SCHEDULED,
      startAt: { gt: session.now },
      publishedAt: { not: null },
      schedule: { status: "PUBLISHED" },
    },
    select: {
      id: true,
      businessDate: true,
      startAt: true,
      endAt: true,
      timezone: true,
      employee: { select: { firstName: true, lastName: true } },
      location: { select: { name: true } },
      position: { select: { name: true } },
    },
    orderBy: { startAt: "asc" },
    take: 60,
  });
}

export type ManagerSwapFilters = {
  status?: string;
  locationId?: string;
  departmentId?: string;
  employeeId?: string;
  from?: string;
  to?: string;
};

export async function getManagerSwapQueue(
  session: EmployeeSession,
  filters: ManagerSwapFilters = {},
) {
  const organizationId = session.employee.organizationId;
  const status = filters.status ?? "open";

  const statusWhere =
    status === "all"
      ? {}
      : status === "open"
        ? { status: { in: [SWAP_STATUSES.PENDING, SWAP_STATUSES.ACCEPTED] } }
        : { status };

  const shiftFilter = {
    ...(filters.locationId ? { locationId: filters.locationId } : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(filters.from || filters.to
      ? {
          businessDate: {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          },
        }
      : {}),
  };

  const where = {
    organizationId,
    ...statusWhere,
    ...(Object.keys(shiftFilter).length ? { shift: shiftFilter } : {}),
    ...(filters.employeeId
      ? {
          OR: [
            { requesterEmployeeId: filters.employeeId },
            { replacementEmployeeId: filters.employeeId },
          ],
        }
      : {}),
  };

  const [records, counts, locations, departments, employees] = await Promise.all([
    prisma.shiftSwapRequest.findMany({
      where,
      select: { id: true },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    prisma.shiftSwapRequest.groupBy({
      by: ["status"],
      where: { organizationId },
      _count: { _all: true },
    }),
    prisma.location.findMany({
      where: { organizationId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.department.findMany({
      where: { organizationId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.employee.findMany({
      where: { organizationId, status: { not: "TERMINATED" } },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
  ]);

  const items = (
    await Promise.all(
      records.map((row) =>
        getManagerSwapDetail(row.id, organizationId, session.organizationTimezone),
      ),
    )
  ).filter((row): row is NonNullable<typeof row> => row != null);

  const countByStatus = new Map(counts.map((row) => [row.status, row._count._all]));

  return {
    items,
    filters: { ...filters, status },
    counts: {
      pending: countByStatus.get(SWAP_STATUSES.PENDING) ?? 0,
      accepted: countByStatus.get(SWAP_STATUSES.ACCEPTED) ?? 0,
      approved: countByStatus.get(SWAP_STATUSES.APPROVED) ?? 0,
      rejected: countByStatus.get(SWAP_STATUSES.REJECTED) ?? 0,
      cancelled: countByStatus.get(SWAP_STATUSES.CANCELLED) ?? 0,
    },
    options: { locations, departments, employees },
  };
}

/* ------------------------------------------------------------------ */
/* Availability                                                        */
/* ------------------------------------------------------------------ */

export async function getAvailabilityData(session: EmployeeSession) {
  const [rows, exceptions] = await Promise.all([
    prisma.availability.findMany({ where: { employeeId: session.employee.id } }),
    prisma.availabilityException.findMany({
      where: { employeeId: session.employee.id },
      orderBy: { date: "asc" },
      take: 30,
    }),
  ]);

  const byDay = new Map(rows.map((row) => [row.dayOfWeek, row]));
  return {
    days: Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      isAvailable: byDay.get(dayOfWeek)?.isAvailable ?? true,
      startMinute: byDay.get(dayOfWeek)?.startMinute ?? null,
      endMinute: byDay.get(dayOfWeek)?.endMinute ?? null,
      updatedAt: byDay.get(dayOfWeek)?.updatedAt ?? null,
    })),
    exceptions,
  };
}

/* ------------------------------------------------------------------ */
/* Manager: scheduling policy and availability-aware checks            */
/* ------------------------------------------------------------------ */

/** One row per organization; created with defaults on first read. */
export async function getSchedulingPolicy(organizationId: string) {
  return prisma.schedulingPolicy.upsert({
    where: { organizationId },
    create: { organizationId },
    update: {},
  });
}

export type ManagerShiftCheck = {
  shiftId: string;
  businessDate: string;
  startAt: Date;
  endAt: Date;
  locationName: string | null;
  status: "OK" | "CONFLICT" | "OVERRIDDEN";
  conflicts: AvailabilityConflict[];
  overrideNote: string | null;
};

export type ManagerEmployeeAvailability = {
  id: string;
  name: string;
  employeeCode: string;
  employmentStatus: string;
  positionName: string | null;
  positionColor: string | null;
  locationName: string | null;
  timezone: string;
  weekly: { dayOfWeek: number; isAvailable: boolean; startMinute: number | null; endMinute: number | null }[];
  exceptions: { id: string; date: string; isAvailable: boolean; startMinute: number | null; endMinute: number | null; note: string | null }[];
  timeOff: { startDate: string; endDate: string; typeName: string }[];
  shifts: ManagerShiftCheck[];
  conflictCount: number;
};

/**
 * Manager view of the whole organization's availability. Every shift in the
 * next 14 days is evaluated against the employee's weekly pattern, dated
 * exceptions and approved time off, then filtered through the organization's
 * enforcement policy. Nothing is trusted from the client and every query is
 * scoped to the manager's organization.
 */
export async function getManagerAvailabilityBoard(session: EmployeeSession) {
  const organizationId = session.employee.organizationId;
  const policy = await getSchedulingPolicy(organizationId);
  const today = session.today;
  const horizonEnd = addDaysISO(today, 14);

  const employees = await prisma.employee.findMany({
    where: { organizationId, status: { not: "TERMINATED" } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      employeeCode: true,
      status: true,
      displayTimezone: true,
      primaryLocation: { select: { name: true, timezone: true } },
      position: { select: { name: true, color: true } },
      availability: true,
      availabilityExceptions: {
        where: { date: { gte: today } },
        orderBy: { date: "asc" },
      },
      timeOffRequests: {
        where: { status: TIME_OFF_STATUSES.APPROVED, endDate: { gte: today } },
        include: { type: { select: { name: true } } },
        orderBy: { startDate: "asc" },
      },
      shifts: {
        where: {
          status: SHIFT_STATUSES.SCHEDULED,
          businessDate: { gte: today, lte: horizonEnd },
        },
        select: {
          id: true,
          businessDate: true,
          startAt: true,
          endAt: true,
          availabilityStatus: true,
          availabilityNote: true,
          availabilityCheckedAt: true,
          location: { select: { name: true } },
        },
        orderBy: { startAt: "asc" },
      },
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });

  const rows: ManagerEmployeeAvailability[] = employees.map((employee) => {
    const timezone =
      employee.displayTimezone ?? employee.primaryLocation?.timezone ?? session.organizationTimezone;
    const timeOff = employee.timeOffRequests.map((request) => ({
      startDate: request.startDate,
      endDate: request.endDate,
      typeName: request.type.name,
    }));

    // An override only stays valid while it is newer than the latest change to
    // availability or approved leave. A new exception or approval invalidates it.
    const latestChange = Math.max(
      ...employee.availability.map((row) => row.updatedAt.getTime()),
      ...employee.availabilityExceptions.map((row) => row.createdAt.getTime()),
      ...employee.timeOffRequests.map((row) => (row.reviewedAt ?? row.updatedAt).getTime()),
      0,
    );

    const shifts: ManagerShiftCheck[] = employee.shifts.map((shift) => {
      const evaluation = evaluateShiftAvailability({
        shift,
        timeZone: timezone,
        weekly: employee.availability,
        exceptions: employee.availabilityExceptions,
        approvedTimeOff: timeOff,
        timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
      });
      const overrideIsFresh =
        shift.availabilityStatus === "OVERRIDDEN" &&
        Boolean(shift.availabilityNote) &&
        shift.availabilityCheckedAt != null &&
        shift.availabilityCheckedAt.getTime() >= latestChange;
      const decision = decideShiftAssignment({
        evaluation,
        policy,
        override: overrideIsFresh ? { note: shift.availabilityNote } : null,
      });

      return {
        shiftId: shift.id,
        businessDate: shift.businessDate,
        startAt: shift.startAt,
        endAt: shift.endAt,
        locationName: shift.location?.name ?? null,
        status: decision.status === "UNCHECKED" ? "OK" : decision.status,
        conflicts: decision.conflicts,
        overrideNote: decision.overrideApplied ? shift.availabilityNote : null,
      };
    });

    return {
      id: employee.id,
      name: `${employee.firstName} ${employee.lastName}`.trim(),
      employeeCode: employee.employeeCode,
      employmentStatus: employee.status,
      positionName: employee.position?.name ?? null,
      positionColor: employee.position?.color ?? null,
      locationName: employee.primaryLocation?.name ?? null,
      timezone,
      weekly: employee.availability
        .map((row) => ({
          dayOfWeek: row.dayOfWeek,
          isAvailable: row.isAvailable,
          startMinute: row.startMinute,
          endMinute: row.endMinute,
        }))
        .sort((a, b) => a.dayOfWeek - b.dayOfWeek),
      exceptions: employee.availabilityExceptions.map((row) => ({
        id: row.id,
        date: row.date,
        isAvailable: row.isAvailable,
        startMinute: row.startMinute,
        endMinute: row.endMinute,
        note: row.note,
      })),
      timeOff,
      shifts,
      conflictCount: shifts.filter((shift) => shift.status === "CONFLICT").length,
    };
  });

  const conflicts = rows.flatMap((employee) =>
    employee.shifts
      .filter((shift) => shift.status === "CONFLICT")
      .map((shift) => ({
        employeeId: employee.id,
        employeeName: employee.name,
        positionName: employee.positionName,
        timezone: employee.timezone,
        shiftId: shift.shiftId,
        businessDate: shift.businessDate,
        startAt: shift.startAt,
        endAt: shift.endAt,
        locationName: shift.locationName,
        conflicts: shift.conflicts,
      })),
  );

  // Staffing coverage: published scheduled headcount per location and date.
  const coverageRows = await prisma.shift.findMany({
    where: {
      organizationId,
      status: SHIFT_STATUSES.SCHEDULED,
      businessDate: { gte: today, lte: horizonEnd },
      schedule: { status: "PUBLISHED" },
    },
    select: { businessDate: true, employeeId: true, locationId: true, location: { select: { name: true } } },
  });
  const coverage = new Map<string, { date: string; locationId: string; locationName: string; employees: Set<string> }>();
  for (const row of coverageRows) {
    const key = `${row.locationId}:${row.businessDate}`;
    const entry = coverage.get(key);
    if (entry) entry.employees.add(row.employeeId);
    else
      coverage.set(key, {
        date: row.businessDate,
        locationId: row.locationId,
        locationName: row.location.name,
        employees: new Set([row.employeeId]),
      });
  }
  const shortages = Array.from(coverage.values())
    .map((entry) => ({
      date: entry.date,
      locationId: entry.locationId,
      locationName: entry.locationName,
      scheduled: entry.employees.size,
      minimum: policy.minimumStaffPerDay,
    }))
    .filter((entry) => entry.scheduled < entry.minimum)
    .sort((a, b) => (a.date === b.date ? a.locationName.localeCompare(b.locationName) : a.date.localeCompare(b.date)));

  return {
    policy,
    today,
    horizonEnd,
    employees: rows,
    conflicts,
    shortages,
    enforcement: policy.availabilityEnforcement ?? AVAILABILITY_ENFORCEMENT.STRICT,
  };
}

/* ------------------------------------------------------------------ */
/* Manager: time-off approval queue                                    */
/* ------------------------------------------------------------------ */

export async function getManagerTimeOffQueue(
  session: EmployeeSession,
  filter: "pending" | "all" = "pending",
) {
  const organizationId = session.employee.organizationId;
  const where = {
    organizationId,
    ...(filter === "pending" ? { status: TIME_OFF_STATUSES.PENDING } : {}),
  };

  const [requests, pendingCount, approvedUpcoming, rejectedCount] = await Promise.all([
    prisma.timeOffRequest.findMany({
      where,
      include: {
        type: { select: { name: true, color: true } },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            position: { select: { name: true } },
            primaryLocation: { select: { name: true } },
          },
        },
        events: { orderBy: { createdAt: "asc" } },
      },
      orderBy: filter === "pending" ? { createdAt: "asc" } : { createdAt: "desc" },
      take: 200,
    }),
    prisma.timeOffRequest.count({ where: { organizationId, status: TIME_OFF_STATUSES.PENDING } }),
    prisma.timeOffRequest.count({
      where: {
        organizationId,
        status: TIME_OFF_STATUSES.APPROVED,
        endDate: { gte: session.today },
      },
    }),
    prisma.timeOffRequest.count({ where: { organizationId, status: TIME_OFF_STATUSES.REJECTED } }),
  ]);

  return { requests, pendingCount, approvedUpcoming, rejectedCount, filter };
}
