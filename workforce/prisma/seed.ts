/**
 * Development / demo seed data for the employee app.
 *
 * Everything here is fictional. It is deterministic: dates are generated
 * relative to the current business week so the app always opens on a week with
 * published shifts, including a completed week (shift history + attendance),
 * an overnight shift, a cancelled shift and pending requests.
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";

import { evaluateShiftAvailability } from "../src/lib/scheduling";
import {
  CALCULATION_VERSION,
  calculateTimesheet,
  TIMESHEET_ACTIONS,
  type TimesheetPolicyRules,
  type TimesheetPunch,
} from "../src/lib/timesheet";
import { addDaysISO, businessDate, startOfWeekISO, zonedTimeToUtc } from "../src/lib/time";

const prisma = new PrismaClient();
const PASSWORD = "Employee123!";

/**
 * Demo data has known passwords. Refuse to run in production, and refuse any
 * non-local database unless the operator explicitly allows it.
 */
function assertSeedAllowed(): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed: NODE_ENV=production. Demo accounts must never reach production.");
  }
  let host = "";
  try {
    host = new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    host = "";
  }
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);
  if (!local && process.env.SEED_ALLOW_REMOTE !== "1") {
    throw new Error(
      `Refusing to seed a non-local database (host: ${host || "unknown"}). Set SEED_ALLOW_REMOTE=1 only for a disposable test database.`,
    );
  }
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

const ORG_TZ = "America/New_York";
const DOWNTOWN_TZ = "America/New_York";
const HARBOR_TZ = "America/Los_Angeles";

async function main() {
  assertSeedAllowed();
  console.log("Clearing existing data…");
  await prisma.session.deleteMany();
  await prisma.notificationDeliveryLog.deleteMany();
  await prisma.notificationDedupKey.deleteMany();
  await prisma.notificationPreference.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.announcement.deleteMany();
  await prisma.attendanceCorrectionEvent.deleteMany();
  await prisma.attendanceCorrection.deleteMany();
  await prisma.timesheetAuditLog.deleteMany();
  await prisma.timesheetEntry.deleteMany();
  await prisma.payPeriod.deleteMany();
  await prisma.overtimePolicy.deleteMany();
  await prisma.attendanceBreak.deleteMany();
  await prisma.attendanceRecord.deleteMany();
  await prisma.breakType.deleteMany();
  await prisma.attendancePolicy.deleteMany();
  await prisma.shiftAssignmentHistory.deleteMany();
  await prisma.shiftSwapEvent.deleteMany();
  await prisma.shiftSwapRequest.deleteMany();
  await prisma.timeOffRequestEvent.deleteMany();
  await prisma.timeOffRequest.deleteMany();
  await prisma.schedulingPolicy.deleteMany();
  await prisma.availabilityException.deleteMany();
  await prisma.availability.deleteMany();
  await prisma.timeOffType.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.schedule.deleteMany();
  await prisma.employeeLocation.deleteMany();
  await prisma.employee.deleteMany();
  await prisma.user.deleteMany();
  await prisma.position.deleteMany();
  await prisma.department.deleteMany();
  await prisma.location.deleteMany();
  await prisma.organization.deleteMany();

  const today = businessDate(new Date(), ORG_TZ);
  const thisWeek = startOfWeekISO(today);
  const lastWeek = addDaysISO(thisWeek, -7);
  const nextWeek = addDaysISO(thisWeek, 7);
  const weekAfter = addDaysISO(thisWeek, 14);

  const org = await prisma.organization.create({
    data: { name: "Northwind Hospitality", timezone: ORG_TZ },
  });

  await prisma.schedulingPolicy.create({
    data: {
      organizationId: org.id,
      availabilityEnforcement: "STRICT",
      allowOverride: true,
      requireOverrideNote: true,
      timeOffBlocksAssignment: true,
      minimumStaffPerDay: 2,
      minimumRestMinutes: 600,
      maxWeeklyMinutes: 0,
    },
  });

  await prisma.attendancePolicy.create({
    data: {
      organizationId: org.id,
      earlyClockInMinutes: 15,
      graceMinutes: 5,
      earlyDepartureGraceMinutes: 5,
      missedClockInMinutes: 45,
      missingClockOutMinutes: 90,
      absenceAfterMinutes: 240,
      verificationMode: "NONE",
    },
  });

  const [paidBreak, unpaidBreak, mealBreak] = await Promise.all([
    prisma.breakType.create({ data: { organizationId: org.id, name: "Paid rest break", paid: true } }),
    prisma.breakType.create({ data: { organizationId: org.id, name: "Unpaid break", paid: false } }),
    prisma.breakType.create({ data: { organizationId: org.id, name: "Meal break", paid: false } }),
  ]);

  const downtown = await prisma.location.create({
    data: {
      organizationId: org.id,
      name: "Downtown Bistro",
      address: "120 Main Street, Brooklyn, NY",
      timezone: DOWNTOWN_TZ,
    },
  });

  const harbor = await prisma.location.create({
    data: {
      organizationId: org.id,
      name: "Harbor Kitchen",
      address: "88 Pier Road, San Francisco, CA",
      timezone: HARBOR_TZ,
    },
  });

  const [kitchen, frontOfHouse, bar] = await Promise.all([
    prisma.department.create({ data: { organizationId: org.id, name: "Kitchen" } }),
    prisma.department.create({ data: { organizationId: org.id, name: "Front of House" } }),
    prisma.department.create({ data: { organizationId: org.id, name: "Bar" } }),
  ]);

  const positionSpecs = [
    { name: "Server", color: "#6366f1" },
    { name: "Barista", color: "#0d9488" },
    { name: "Line Cook", color: "#f59e0b" },
    { name: "Host", color: "#db2777" },
    { name: "Bar Manager", color: "#0ea5e9" },
  ];
  const positions: Record<string, string> = {};
  for (const spec of positionSpecs) {
    const created = await prisma.position.create({
      data: { organizationId: org.id, name: spec.name, color: spec.color },
    });
    positions[spec.name] = created.id;
  }

  const passwordHash = hashPassword(PASSWORD);

  type SeedEmployee = {
    code: string;
    first: string;
    last: string;
    email: string;
    phone: string;
    locationId: string;
    departmentId: string;
    positionName: string;
    employmentType: string;
    hireDate: string;
    role?: string;
    displayTimezone?: string;
  };

  const specs: SeedEmployee[] = [
    {
      code: "NW-1001",
      first: "Maya",
      last: "Chen",
      email: "maya.chen@rea-demo.test",
      phone: "+1 (718) 555-0142",
      locationId: downtown.id,
      departmentId: frontOfHouse.id,
      positionName: "Server",
      employmentType: "FULL_TIME",
      hireDate: "2023-04-10",
    },
    {
      code: "NW-1002",
      first: "Luis",
      last: "Ortega",
      email: "luis.ortega@rea-demo.test",
      phone: "+1 (718) 555-0188",
      locationId: downtown.id,
      departmentId: bar.id,
      positionName: "Barista",
      employmentType: "PART_TIME",
      hireDate: "2024-01-22",
    },
    {
      code: "NW-1003",
      first: "Priya",
      last: "Raman",
      email: "priya.raman@rea-demo.test",
      phone: "+1 (415) 555-0119",
      locationId: harbor.id,
      departmentId: kitchen.id,
      positionName: "Line Cook",
      employmentType: "FULL_TIME",
      hireDate: "2022-09-05",
    },
    {
      code: "NW-1004",
      first: "Devon",
      last: "Brooks",
      email: "devon.brooks@rea-demo.test",
      phone: "+1 (718) 555-0173",
      locationId: downtown.id,
      departmentId: frontOfHouse.id,
      positionName: "Host",
      employmentType: "PART_TIME",
      hireDate: "2025-02-17",
    },
    {
      code: "NW-1005",
      first: "Nina",
      last: "Patel",
      email: "nina.patel@rea-demo.test",
      phone: "+1 (718) 555-0161",
      locationId: downtown.id,
      departmentId: frontOfHouse.id,
      positionName: "Server",
      employmentType: "FULL_TIME",
      hireDate: "2023-11-06",
    },
    {
      code: "NW-1006",
      first: "Omar",
      last: "Haddad",
      email: "omar.haddad@rea-demo.test",
      phone: "+1 (718) 555-0192",
      locationId: downtown.id,
      departmentId: bar.id,
      positionName: "Barista",
      employmentType: "PART_TIME",
      hireDate: "2024-06-03",
    },
    {
      code: "NW-1007",
      first: "Sofia",
      last: "Reyes",
      email: "sofia.reyes@rea-demo.test",
      phone: "+1 (415) 555-0155",
      locationId: harbor.id,
      departmentId: kitchen.id,
      positionName: "Line Cook",
      employmentType: "FULL_TIME",
      hireDate: "2023-02-13",
    },
    {
      code: "NW-1000",
      first: "Alex",
      last: "Rivera",
      email: "alex.rivera@rea-demo.test",
      phone: "+1 (718) 555-0100",
      locationId: downtown.id,
      departmentId: bar.id,
      positionName: "Bar Manager",
      employmentType: "FULL_TIME",
      hireDate: "2021-03-01",
      role: "MANAGER",
    },
  ];

  const employees: Record<string, { id: string; locationId: string; timezone: string; departmentId: string; positionId: string }> = {};

  for (const spec of specs) {
    const user = await prisma.user.create({
      data: {
        organizationId: org.id,
        email: spec.email,
        name: `${spec.first} ${spec.last}`,
        passwordHash,
        role: spec.role ?? "EMPLOYEE",
      },
    });

    const employee = await prisma.employee.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        employeeCode: spec.code,
        firstName: spec.first,
        lastName: spec.last,
        email: spec.email,
        phone: spec.phone,
        hireDate: new Date(`${spec.hireDate}T12:00:00.000Z`),
        employmentType: spec.employmentType,
        status: "ACTIVE",
        displayTimezone: spec.displayTimezone ?? null,
        primaryLocationId: spec.locationId,
        departmentId: spec.departmentId,
        positionId: positions[spec.positionName],
        locations: { create: [{ locationId: spec.locationId, isPrimary: true }] },
      },
    });

    employees[spec.code] = {
      id: employee.id,
      locationId: spec.locationId,
      timezone: spec.locationId === harbor.id ? HARBOR_TZ : DOWNTOWN_TZ,
      departmentId: spec.departmentId,
      positionId: positions[spec.positionName],
    };
  }

  // Maya also picks up shifts at the Harbor Kitchen occasionally.
  await prisma.employeeLocation.create({
    data: { employeeId: employees["NW-1001"].id, locationId: harbor.id, isPrimary: false },
  });

  await prisma.employee.update({
    where: { id: employees["NW-1002"].id },
    data: { managerId: employees["NW-1000"].id },
  });
  await prisma.employee.update({
    where: { id: employees["NW-1001"].id },
    data: { managerId: employees["NW-1000"].id },
  });

  // ---------------------------------------------------------------- schedules
  const scheduleIds = new Map<string, string>();
  for (const week of [lastWeek, thisWeek, nextWeek, weekAfter]) {
    for (const location of [downtown, harbor]) {
      const created = await prisma.schedule.create({
        data: {
          organizationId: org.id,
          locationId: location.id,
          weekStart: new Date(`${week}T05:00:00.000Z`),
          status: "PUBLISHED",
          publishedAt: new Date(`${addDaysISO(week, -4)}T14:00:00.000Z`),
        },
      });
      scheduleIds.set(`${location.id}:${week}`, created.id);
    }
  }

  type ShiftSeed = {
    employeeCode: string;
    date: string;
    start: [number, number];
    end: [number, number];
    breakMinutes?: number;
    status?: "SCHEDULED" | "CANCELLED";
    managerNotes?: string;
  };

  function weekPatterns(week: string, includeCancelled: boolean): ShiftSeed[] {
    const at = (offset: number) => addDaysISO(week, offset);
    return [
      // Maya — Server at Downtown Bistro
      { employeeCode: "NW-1001", date: at(0), start: [16, 0], end: [23, 0], breakMinutes: 30 },
      { employeeCode: "NW-1001", date: at(2), start: [16, 0], end: [23, 0], breakMinutes: 30 },
      {
        employeeCode: "NW-1001",
        date: at(3),
        start: [22, 0],
        end: [6, 0],
        breakMinutes: 30,
        managerNotes: "Close the bar with the night crew; count the tills before locking up.",
      },
      { employeeCode: "NW-1001", date: at(5), start: [11, 0], end: [19, 0], breakMinutes: 30 },
      ...(includeCancelled
        ? [
            {
              employeeCode: "NW-1001" as const,
              date: at(2),
              start: [11, 0] as [number, number],
              end: [16, 0] as [number, number],
              breakMinutes: 15,
              status: "CANCELLED" as const,
              managerNotes: "Private event cancelled.",
            },
          ]
        : []),
      // Luis — Barista
      { employeeCode: "NW-1002", date: at(0), start: [7, 0], end: [13, 0], breakMinutes: 15 },
      { employeeCode: "NW-1002", date: at(2), start: [7, 0], end: [13, 0], breakMinutes: 15 },
      { employeeCode: "NW-1002", date: at(4), start: [8, 0], end: [14, 0], breakMinutes: 15 },
      { employeeCode: "NW-1002", date: at(6), start: [9, 0], end: [15, 0], breakMinutes: 15 },
      // Priya — Line Cook at Harbor Kitchen (Pacific time)
      { employeeCode: "NW-1003", date: at(1), start: [10, 0], end: [18, 0], breakMinutes: 30 },
      { employeeCode: "NW-1003", date: at(3), start: [10, 0], end: [18, 0], breakMinutes: 30 },
      { employeeCode: "NW-1003", date: at(5), start: [12, 0], end: [20, 0], breakMinutes: 30 },
      // Devon — Host
      { employeeCode: "NW-1004", date: at(3), start: [17, 0], end: [22, 0], breakMinutes: 0 },
      { employeeCode: "NW-1004", date: at(5), start: [17, 0], end: [22, 0], breakMinutes: 0 },
      // Nina — Server (exchange partner for Maya)
      { employeeCode: "NW-1005", date: at(1), start: [16, 0], end: [23, 0], breakMinutes: 30 },
      // Omar — Barista (cover for Luis)
      { employeeCode: "NW-1006", date: at(0), start: [7, 0], end: [13, 0], breakMinutes: 15 },
      { employeeCode: "NW-1006", date: at(2), start: [7, 0], end: [13, 0], breakMinutes: 15 },
      // Sofia — Line Cook at Harbor (manager replacement partner for Priya)
      { employeeCode: "NW-1007", date: at(1), start: [10, 0], end: [18, 0], breakMinutes: 30 },
      { employeeCode: "NW-1007", date: at(3), start: [10, 0], end: [18, 0], breakMinutes: 30 },
    ];
  }

  const allShiftSeeds: { week: string; shift: ShiftSeed }[] = [];
  for (const week of [lastWeek, thisWeek, nextWeek, weekAfter]) {
    for (const shift of weekPatterns(week, week === nextWeek)) {
      allShiftSeeds.push({ week, shift });
    }
  }

  for (const { week, shift } of allShiftSeeds) {
    const employee = employees[shift.employeeCode];
    const scheduleKey = `${employee.locationId}:${week}`;
    const scheduleId = scheduleIds.get(scheduleKey);
    if (!scheduleId) throw new Error(`Missing schedule ${scheduleKey}`);

    const startAt = zonedTimeToUtc(shift.date, shift.start[0], shift.start[1], employee.timezone);
    const endsNextDay =
      shift.end[0] < shift.start[0] || (shift.end[0] === shift.start[0] && shift.end[1] <= shift.start[1]);
    const endDate = endsNextDay ? addDaysISO(shift.date, 1) : shift.date;
    const endAt = zonedTimeToUtc(endDate, shift.end[0], shift.end[1], employee.timezone);

    await prisma.shift.create({
      data: {
        organizationId: org.id,
        scheduleId,
        employeeId: employee.id,
        locationId: employee.locationId,
        departmentId: employee.departmentId,
        positionId: employee.positionId,
        businessDate: shift.date,
        timezone: employee.timezone,
        startAt,
        endAt,
        breakMinutes: shift.breakMinutes ?? 0,
        status: shift.status ?? "SCHEDULED",
        managerNotes: shift.managerNotes ?? null,
        publishedAt: new Date(`${addDaysISO(week, -4)}T14:00:00.000Z`),
      },
    });
  }

  const maya = employees["NW-1001"];
  const luis = employees["NW-1002"];
  const priya = employees["NW-1003"];
  const devon = employees["NW-1004"];
  const nina = employees["NW-1005"];
  const omar = employees["NW-1006"];
  const sofia = employees["NW-1007"];

  // ------------------------------------------------------------- attendance
  // Real clock data for the last three weeks. Variations are deterministic so
  // the manager board always shows on-time, late, early, missing and corrected
  // sessions without any hardcoded dashboard statistics.
  const approvedLeave = await prisma.timeOffRequest.findMany({
    where: { organizationId: org.id, status: "APPROVED" },
    select: { employeeId: true, startDate: true, endDate: true },
  });
  const onLeave = (employeeId: string, date: string) =>
    approvedLeave.some(
      (row) => row.employeeId === employeeId && row.startDate <= date && row.endDate >= date,
    );

  const now = new Date();
  const missingShift = await prisma.shift.findFirst({
    where: {
      organizationId: org.id,
      employeeId: employees["NW-1002"].id,
      status: "SCHEDULED",
      publishedAt: { not: null },
      endAt: { lt: new Date(now.getTime() - 2 * 60 * 60 * 1000) },
    },
    orderBy: { startAt: "desc" },
  });

  const pastShifts = await prisma.shift.findMany({
    where: {
      organizationId: org.id,
      status: "SCHEDULED",
      publishedAt: { not: null },
      businessDate: { gte: addDaysISO(today, -21) },
      endAt: { lt: new Date(now.getTime() - 60 * 60 * 1000) },
    },
    orderBy: { startAt: "asc" },
    select: {
      id: true,
      employeeId: true,
      businessDate: true,
      timezone: true,
      startAt: true,
      endAt: true,
      breakMinutes: true,
      locationId: true,
    },
  });

  const createdRecords: { id: string; employeeId: string; shiftId: string; clockInAt: Date; clockOutAt: Date | null; timezone: string; businessDate: string }[] = [];
  let index = 0;

  for (const shift of pastShifts) {
    index += 1;
    if (shift.id === missingShift?.id) continue;
    if (onLeave(shift.employeeId, shift.businessDate)) continue;
    // Leave a few shifts without any punch so absence and missed clock-ins are visible.
    if (index % 11 === 0) continue;

    const late = index % 6 === 0;
    const early = index % 9 === 0;
    const clockInAt = new Date(shift.startAt.getTime() + (late ? 14 : -3) * 60 * 1000);
    const clockOutAt = new Date(
      shift.endAt.getTime() + (early ? -35 : 4) * 60 * 1000,
    );
    const durationMinutes = Math.round((shift.endAt.getTime() - shift.startAt.getTime()) / 60000);
    const hasBreak = durationMinutes >= 300;
    const breakStart = new Date(clockInAt.getTime() + 3 * 60 * 60 * 1000);
    const breakEnd = new Date(breakStart.getTime() + (shift.breakMinutes || 30) * 60 * 1000);
    const paid = hasBreak && index % 4 === 0;
    const breakLength = hasBreak && breakEnd < clockOutAt
      ? Math.round((breakEnd.getTime() - breakStart.getTime()) / 60000)
      : 0;

    const record = await prisma.attendanceRecord.create({
      data: {
        organizationId: org.id,
        employeeId: shift.employeeId,
        shiftId: shift.id,
        locationId: shift.locationId,
        businessDate: shift.businessDate,
        timezone: shift.timezone,
        scheduledStartAt: shift.startAt,
        scheduledEndAt: shift.endAt,
        clockInAt,
        clockOutAt,
        breakMinutes: paid ? 0 : breakLength,
        paidBreakMinutes: paid ? breakLength : 0,
        source: index % 3 === 0 ? "IMPORT" : "KIOSK",
        clockInNote: index % 3 === 0 ? "Imported from the back-office terminal." : null,
        breaks: breakLength
          ? {
              create: [
                {
                  organizationId: org.id,
                  breakTypeId: paid ? paidBreak.id : index % 5 === 0 ? mealBreak.id : unpaidBreak.id,
                  startedAt: breakStart,
                  endedAt: breakEnd,
                },
              ],
            }
          : undefined,
      },
      select: { id: true, clockInAt: true, clockOutAt: true },
    });
    createdRecords.push({
      id: record.id,
      employeeId: shift.employeeId,
      shiftId: shift.id,
      clockInAt: record.clockInAt,
      clockOutAt: record.clockOutAt,
      timezone: shift.timezone,
      businessDate: shift.businessDate,
    });
  }

  // A session with no clock-out: the manager board reports a missing clock-out.
  if (missingShift) {
    const record = await prisma.attendanceRecord.create({
      data: {
        organizationId: org.id,
        employeeId: missingShift.employeeId,
        shiftId: missingShift.id,
        locationId: missingShift.locationId,
        businessDate: missingShift.businessDate,
        timezone: missingShift.timezone,
        scheduledStartAt: missingShift.startAt,
        scheduledEndAt: missingShift.endAt,
        clockInAt: new Date(missingShift.startAt.getTime() + 2 * 60 * 1000),
        clockOutAt: null,
        source: "KIOSK",
      },
      select: { id: true, clockInAt: true, clockOutAt: true },
    });
    createdRecords.push({
      id: record.id,
      employeeId: missingShift.employeeId,
      shiftId: missingShift.id,
      clockInAt: record.clockInAt,
      clockOutAt: record.clockOutAt,
      timezone: missingShift.timezone,
      businessDate: missingShift.businessDate,
    });
  }

  // An open session on a shift that is running right now, with an active break.
  const liveShift = await prisma.shift.findFirst({
    where: {
      organizationId: org.id,
      status: "SCHEDULED",
      publishedAt: { not: null },
      startAt: { lte: now },
      endAt: { gt: now },
    },
    orderBy: { startAt: "asc" },
  });
  if (liveShift) {
    const clockInAt = new Date(Math.max(liveShift.startAt.getTime(), now.getTime() - 2 * 60 * 60 * 1000));
    const breakStartedAt = new Date(now.getTime() - 12 * 60 * 1000);
    await prisma.attendanceRecord.create({
      data: {
        organizationId: org.id,
        employeeId: liveShift.employeeId,
        shiftId: liveShift.id,
        locationId: liveShift.locationId,
        businessDate: liveShift.businessDate,
        timezone: liveShift.timezone,
        scheduledStartAt: liveShift.startAt,
        scheduledEndAt: liveShift.endAt,
        clockInAt,
        source: "WEB",
        breaks: {
          create: [
            {
              organizationId: org.id,
              breakTypeId: paidBreak.id,
              startedAt: breakStartedAt,
            },
          ],
        },
      },
    });
  }

  // Approved correction: Maya's clock-in was fixed. The original value stays on
  // the request and in the audit timeline.
  const mayaCompleted = createdRecords
    .filter((row) => row.employeeId === maya.id && row.clockOutAt)
    .sort((a, b) => b.clockInAt.getTime() - a.clockInAt.getTime())[0];
  if (mayaCompleted) {
    const originalValue = mayaCompleted.clockInAt;
    const proposedValue = new Date(originalValue.getTime() - 12 * 60 * 1000);
    await prisma.attendanceRecord.update({
      where: { id: mayaCompleted.id },
      data: { clockInAt: proposedValue, clockInNote: "Corrected by Alex Rivera" },
    });
    const correction = await prisma.attendanceCorrection.create({
      data: {
        organizationId: org.id,
        employeeId: maya.id,
        attendanceId: mayaCompleted.id,
        field: "CLOCK_IN",
        originalValue,
        proposedValue,
        reason: "SYSTEM_ERROR",
        explanation: "The terminal clock was four minutes slow, so I started earlier than recorded.",
        status: "APPROVED",
        reviewerId: null,
        reviewerName: "Alex Rivera",
        reviewedAt: new Date(originalValue.getTime() + 24 * 60 * 60 * 1000),
        decisionNote: "Confirmed with the opening checklist.",
      },
    });
    await prisma.attendanceCorrectionEvent.createMany({
      data: [
        {
          correctionId: correction.id,
          action: "SUBMITTED",
          actorName: "Maya Chen",
          actorRole: "EMPLOYEE",
          note: correction.explanation,
          createdAt: new Date(originalValue.getTime() + 20 * 60 * 60 * 1000),
        },
        {
          correctionId: correction.id,
          action: "APPROVED",
          actorName: "Alex Rivera",
          actorRole: "MANAGER",
          note: correction.decisionNote,
          createdAt: new Date(originalValue.getTime() + 24 * 60 * 60 * 1000),
        },
      ],
    });
  }

  // Pending correction: Luis reported a missing clock-out on a completed shift.
  const luisCompleted = createdRecords
    .filter((row) => row.employeeId === luis.id && row.clockOutAt && row.id !== mayaCompleted?.id)
    .sort((a, b) => b.clockInAt.getTime() - a.clockInAt.getTime())[0];
  if (luisCompleted) {
    const correction = await prisma.attendanceCorrection.create({
      data: {
        organizationId: org.id,
        employeeId: luis.id,
        attendanceId: luisCompleted.id,
        field: "CLOCK_OUT",
        originalValue: luisCompleted.clockOutAt,
        proposedValue: new Date((luisCompleted.clockOutAt as Date).getTime() + 15 * 60 * 1000),
        reason: "WRONG_TIME",
        explanation: "I finished the closing checklist after clocking out. Please add 15 minutes.",
        status: "PENDING",
      },
    });
    await prisma.attendanceCorrectionEvent.create({
      data: {
        correctionId: correction.id,
        action: "SUBMITTED",
        actorName: "Luis Ortega",
        actorRole: "EMPLOYEE",
        note: correction.explanation,
      },
    });
  }

  console.log(`  Attendance records: ${createdRecords.length} imported/clocked sessions`);

  // ---------------------------------------------------------------- time off
  const [vacation, sick, personal] = await Promise.all([
    prisma.timeOffType.create({
      data: { organizationId: org.id, name: "Vacation", color: "#4f46e5" },
    }),
    prisma.timeOffType.create({
      data: { organizationId: org.id, name: "Sick leave", color: "#d92845" },
    }),
    prisma.timeOffType.create({
      data: { organizationId: org.id, name: "Personal", color: "#0d9488" },
    }),
  ]);

  const mayaVacation = await prisma.timeOffRequest.create({
    data: {
      organizationId: org.id,
      employeeId: maya.id,
      typeId: vacation.id,
      startDate: addDaysISO(thisWeek, 17),
      endDate: addDaysISO(thisWeek, 19),
      note: "Family trip over the holidays. Happy to swap the Saturday shift.",
      status: "PENDING",
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 5),
    },
  });
  const mayaPersonal = await prisma.timeOffRequest.create({
    data: {
      organizationId: org.id,
      employeeId: maya.id,
      typeId: personal.id,
      startDate: addDaysISO(lastWeek, 1),
      endDate: addDaysISO(lastWeek, 2),
      note: "Apartment move.",
      status: "APPROVED",
      reviewerName: "Alex Rivera",
      reviewNote: "Approved. Devon covered the Tuesday close.",
      reviewedAt: new Date(`${addDaysISO(lastWeek, -6)}T16:00:00.000Z`),
      createdAt: new Date(`${addDaysISO(lastWeek, -7)}T09:15:00.000Z`),
    },
  });
  const mayaSick = await prisma.timeOffRequest.create({
    data: {
      organizationId: org.id,
      employeeId: maya.id,
      typeId: sick.id,
      startDate: addDaysISO(thisWeek, -24),
      endDate: addDaysISO(thisWeek, -24),
      note: "Flu.",
      status: "REJECTED",
      reviewerName: "Alex Rivera",
      reviewNote: "Please call the store before 8 AM next time. Retroactive sick leave needs a doctor's note.",
      reviewedAt: new Date(`${addDaysISO(thisWeek, -25)}T15:30:00.000Z`),
      createdAt: new Date(`${addDaysISO(thisWeek, -26)}T08:40:00.000Z`),
    },
  });
  const luisVacation = await prisma.timeOffRequest.create({
    data: {
      organizationId: org.id,
      employeeId: luis.id,
      typeId: vacation.id,
      startDate: addDaysISO(nextWeek, 2),
      endDate: addDaysISO(nextWeek, 4),
      note: "Wedding.",
      status: "PENDING",
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 26),
    },
  });
  const priyaLeave = await prisma.timeOffRequest.create({
    data: {
      organizationId: org.id,
      employeeId: priya.id,
      typeId: vacation.id,
      startDate: addDaysISO(nextWeek, 3),
      endDate: addDaysISO(nextWeek, 3),
      note: "Family appointment in the city.",
      status: "APPROVED",
      reviewerName: "Alex Rivera",
      reviewNote: "Approved; the Thursday prep list moves to Wednesday.",
      reviewedAt: new Date(Date.now() - 1000 * 60 * 60 * 40),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 60),
    },
  });

  await prisma.timeOffRequestEvent.createMany({
    data: [
      {
        requestId: mayaVacation.id,
        action: "SUBMITTED",
        actorName: "Maya Chen",
        actorRole: "EMPLOYEE",
        note: mayaVacation.note,
        createdAt: mayaVacation.createdAt,
      },
      {
        requestId: mayaPersonal.id,
        action: "SUBMITTED",
        actorName: "Maya Chen",
        actorRole: "EMPLOYEE",
        createdAt: mayaPersonal.createdAt,
      },
      {
        requestId: mayaPersonal.id,
        action: "APPROVED",
        actorName: "Alex Rivera",
        actorRole: "MANAGER",
        note: mayaPersonal.reviewNote,
        createdAt: mayaPersonal.reviewedAt ?? mayaPersonal.createdAt,
      },
      {
        requestId: mayaSick.id,
        action: "SUBMITTED",
        actorName: "Maya Chen",
        actorRole: "EMPLOYEE",
        createdAt: mayaSick.createdAt,
      },
      {
        requestId: mayaSick.id,
        action: "REJECTED",
        actorName: "Alex Rivera",
        actorRole: "MANAGER",
        note: mayaSick.reviewNote,
        createdAt: mayaSick.reviewedAt ?? mayaSick.createdAt,
      },
      {
        requestId: luisVacation.id,
        action: "SUBMITTED",
        actorName: "Luis Ortega",
        actorRole: "EMPLOYEE",
        note: luisVacation.note,
        createdAt: luisVacation.createdAt,
      },
      {
        requestId: priyaLeave.id,
        action: "SUBMITTED",
        actorName: "Priya Raman",
        actorRole: "EMPLOYEE",
        createdAt: priyaLeave.createdAt,
      },
      {
        requestId: priyaLeave.id,
        action: "APPROVED",
        actorName: "Alex Rivera",
        actorRole: "MANAGER",
        note: priyaLeave.reviewNote,
        createdAt: priyaLeave.reviewedAt ?? priyaLeave.createdAt,
      },
    ],
  });

  // ------------------------------------------------------------------ swaps
  const mayaSaturday = await prisma.shift.findFirst({
    where: { employeeId: maya.id, businessDate: addDaysISO(nextWeek, 5) },
  });
  const priyaSaturday = await prisma.shift.findFirst({
    where: { employeeId: priya.id, businessDate: addDaysISO(thisWeek, 5) },
  });
  const luisFriday = await prisma.shift.findFirst({
    where: { employeeId: luis.id, businessDate: addDaysISO(thisWeek, 4) },
  });
  const ninaTuesday = await prisma.shift.findFirst({
    where: { employeeId: nina.id, businessDate: addDaysISO(nextWeek, 1) },
  });
  const ninaLastWeek = await prisma.shift.findFirst({
    where: { employeeId: nina.id, businessDate: addDaysISO(lastWeek, 1) },
  });

  // Pending direct exchange: Maya offers Saturday, asks for Nina's Tuesday.
  if (mayaSaturday && ninaTuesday) {
    const request = await prisma.shiftSwapRequest.create({
      data: {
        organizationId: org.id,
        requestType: "DIRECT_EXCHANGE",
        requesterEmployeeId: maya.id,
        shiftId: mayaSaturday.id,
        replacementEmployeeId: nina.id,
        exchangeShiftId: ninaTuesday.id,
        status: "PENDING",
        note: "Family trip. Could we trade my Saturday for your Tuesday?",
      },
    });
    await prisma.shiftSwapEvent.create({
      data: {
        requestId: request.id,
        action: "SUBMITTED",
        actorName: "Maya Chen",
        actorRole: "EMPLOYEE",
        note: request.note,
      },
    });
  }

  // Pending open give-away: Luis offers Friday to any eligible barista.
  if (luisFriday) {
    const request = await prisma.shiftSwapRequest.create({
      data: {
        organizationId: org.id,
        requestType: "GIVE_AWAY",
        requesterEmployeeId: luis.id,
        shiftId: luisFriday.id,
        status: "PENDING",
        note: "Wedding on Friday. Open to any barista who can cover the morning.",
      },
    });
    await prisma.shiftSwapEvent.create({
      data: {
        requestId: request.id,
        action: "SUBMITTED",
        actorName: "Luis Ortega",
        actorRole: "EMPLOYEE",
        note: request.note,
      },
    });
  }

  // Accepted give-away: Sofia agreed to take Priya's Saturday. Manager decision pending.
  if (priyaSaturday) {
    const request = await prisma.shiftSwapRequest.create({
      data: {
        organizationId: org.id,
        requestType: "GIVE_AWAY",
        requesterEmployeeId: priya.id,
        shiftId: priyaSaturday.id,
        replacementEmployeeId: sofia.id,
        status: "ACCEPTED",
        respondedAt: new Date(Date.now() - 1000 * 60 * 60 * 4),
        note: "Sofia offered to cover my Saturday prep shift.",
      },
    });
    await prisma.shiftSwapEvent.createMany({
      data: [
        {
          requestId: request.id,
          action: "SUBMITTED",
          actorName: "Priya Raman",
          actorRole: "EMPLOYEE",
          note: request.note,
          createdAt: new Date(Date.now() - 1000 * 60 * 60 * 5),
        },
        {
          requestId: request.id,
          action: "ACCEPTED",
          actorName: "Sofia Reyes",
          actorRole: "EMPLOYEE",
          createdAt: new Date(Date.now() - 1000 * 60 * 60 * 4),
        },
      ],
    });
  }

  // Completed historical swap: Nina's past Tuesday shift moved to Maya.
  if (ninaLastWeek) {
    const request = await prisma.shiftSwapRequest.create({
      data: {
        organizationId: org.id,
        requestType: "GIVE_AWAY",
        requesterEmployeeId: nina.id,
        shiftId: ninaLastWeek.id,
        replacementEmployeeId: maya.id,
        status: "APPROVED",
        reviewerId: null,
        reviewerName: "Alex Rivera",
        reviewedAt: new Date(`${addDaysISO(lastWeek, -3)}T18:00:00.000Z`),
        reviewNote: "Covered by Maya Chen.",
        completedAt: new Date(`${addDaysISO(lastWeek, -3)}T18:00:00.000Z`),
        note: "Need the evening off.",
      },
    });
    await prisma.shift.update({
      where: { id: ninaLastWeek.id },
      data: { employeeId: maya.id, revision: { increment: 1 } },
    });
    await prisma.shiftAssignmentHistory.create({
      data: {
        organizationId: org.id,
        shiftId: ninaLastWeek.id,
        swapRequestId: request.id,
        previousEmployeeId: nina.id,
        previousEmployeeName: "Nina Patel",
        newEmployeeId: maya.id,
        newEmployeeName: "Maya Chen",
        action: "REASSIGNED",
        shiftRevision: ninaLastWeek.revision + 1,
        actorName: "Alex Rivera",
        note: request.reviewNote,
      },
    });
    await prisma.shiftSwapEvent.createMany({
      data: [
        {
          requestId: request.id,
          action: "SUBMITTED",
          actorName: "Nina Patel",
          actorRole: "EMPLOYEE",
          note: request.note,
          createdAt: new Date(`${addDaysISO(lastWeek, -5)}T09:00:00.000Z`),
        },
        {
          requestId: request.id,
          action: "ACCEPTED",
          actorName: "Maya Chen",
          actorRole: "EMPLOYEE",
          createdAt: new Date(`${addDaysISO(lastWeek, -4)}T10:00:00.000Z`),
        },
        {
          requestId: request.id,
          action: "APPROVED",
          actorName: "Alex Rivera",
          actorRole: "MANAGER",
          note: request.reviewNote,
          createdAt: new Date(`${addDaysISO(lastWeek, -3)}T18:00:00.000Z`),
        },
      ],
    });
  }


  // ----------------------------------------------------------- availability
  const availabilitySpec: { dayOfWeek: number; isAvailable: boolean; startMinute: number | null; endMinute: number | null }[] = [
    { dayOfWeek: 0, isAvailable: false, startMinute: null, endMinute: null },
    { dayOfWeek: 1, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
    { dayOfWeek: 2, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
    { dayOfWeek: 3, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
    { dayOfWeek: 4, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
    { dayOfWeek: 5, isAvailable: true, startMinute: 10 * 60, endMinute: 20 * 60 },
    { dayOfWeek: 6, isAvailable: false, startMinute: null, endMinute: null },
  ];

  for (const row of availabilitySpec) {
    await prisma.availability.create({ data: { employeeId: maya.id, ...row } });
  }

  // Luis works mornings, Priya works kitchen hours, Devon only works weekends.
  function weekly(employeeId: string, pattern: [boolean, number | null, number | null][]): {
    employeeId: string;
    dayOfWeek: number;
    isAvailable: boolean;
    startMinute: number | null;
    endMinute: number | null;
  }[] {
    return pattern.map(([available, startMinute, endMinute], dayOfWeek) => ({
      employeeId,
      dayOfWeek,
      isAvailable: available,
      startMinute: available ? startMinute : null,
      endMinute: available ? endMinute : null,
    }));
  }

  const off: [boolean, number | null, number | null] = [false, null, null];
  const hours = (startHour: number, endHour: number): [boolean, number, number] => [
    true,
    startHour * 60,
    endHour * 60,
  ];

  await prisma.availability.createMany({
    data: [
      ...weekly(luis.id, [off, hours(6, 14), hours(6, 14), hours(6, 14), hours(6, 14), hours(6, 14), hours(8, 16)]),
      ...weekly(priya.id, [
        off,
        hours(9, 21),
        hours(9, 21),
        hours(9, 21),
        hours(9, 21),
        hours(9, 21),
        hours(10, 21),
      ]),
      ...weekly(devon.id, [hours(16, 23), off, off, off, off, off, hours(16, 23)]),
      ...weekly(nina.id, [
        hours(10, 23),
        hours(10, 23),
        hours(10, 23),
        hours(10, 23),
        hours(10, 23),
        hours(10, 23),
        hours(10, 23),
      ]),
      ...weekly(omar.id, [off, hours(6, 14), hours(6, 14), hours(6, 14), hours(6, 14), hours(6, 14), off]),
      ...weekly(sofia.id, [
        off,
        hours(9, 21),
        hours(9, 21),
        hours(9, 21),
        hours(9, 21),
        hours(9, 21),
        hours(10, 21),
      ]),
    ],
  });

  await prisma.availabilityException.createMany({
    data: [
      {
        employeeId: maya.id,
        date: addDaysISO(thisWeek, 17),
        isAvailable: false,
        note: "Holiday travel (pending time-off request).",
      },
      {
        employeeId: maya.id,
        date: addDaysISO(thisWeek, 13),
        isAvailable: true,
        startMinute: 14 * 60,
        endMinute: 22 * 60,
        note: "Can pick up an extra shift on my day off.",
      },
    ],
  });

  // ------------------------------------ availability checks on every shift
  const policy = await prisma.schedulingPolicy.findUniqueOrThrow({ where: { organizationId: org.id } });
  const schedulingEmployees = await prisma.employee.findMany({
    where: { organizationId: org.id },
    select: {
      id: true,
      displayTimezone: true,
      primaryLocation: { select: { timezone: true } },
      availability: true,
      availabilityExceptions: true,
      timeOffRequests: {
        where: { status: "APPROVED" },
        include: { type: { select: { name: true } } },
      },
    },
  });
  const schedulingEmployeeById = new Map(schedulingEmployees.map((row) => [row.id, row]));
  const scheduledShifts = await prisma.shift.findMany({
    where: { organizationId: org.id, status: "SCHEDULED" },
  });

  for (const shift of scheduledShifts) {
    const employee = schedulingEmployeeById.get(shift.employeeId);
    if (!employee) continue;
    const timeZone = employee.displayTimezone ?? employee.primaryLocation?.timezone ?? ORG_TZ;
    const evaluation = evaluateShiftAvailability({
      shift,
      timeZone,
      weekly: employee.availability,
      exceptions: employee.availabilityExceptions,
      approvedTimeOff: employee.timeOffRequests.map((request) => ({
          startDate: request.startDate,
          endDate: request.endDate,
          typeName: request.type.name,
        })),
      timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
    });
    await prisma.shift.update({
      where: { id: shift.id },
      data: {
        availabilityStatus: evaluation.conflicts.length > 0 ? "CONFLICT" : "OK",
        availabilityCheckedAt: new Date(),
      },
    });
  }

  console.log(`  Availability checks: ${scheduledShifts.length} shifts evaluated`);

  // ---------------------------------------------------------- announcements
  await prisma.announcement.createMany({
    data: [
      {
        organizationId: org.id,
        locationId: null,
        title: "Holiday schedule is live",
        body: "The December 21–27 schedule is published. Please review your shifts and submit any time-off requests before Friday.",
        authorName: "Alex Rivera",
        targetType: "ALL",
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 20),
      },
      {
        organizationId: org.id,
        locationId: downtown.id,
        title: "New break policy",
        body: "Shifts longer than six hours now include a 30-minute unpaid break. Your break is shown on every shift card.",
        authorName: "People Operations",
        targetType: "LOCATION",
        targetValue: downtown.id,
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 72),
      },
      {
        organizationId: org.id,
        locationId: harbor.id,
        title: "Harbor Kitchen deep clean",
        body: "The kitchen closes at 3 PM on Thursday for scheduled maintenance.",
        authorName: "Harbor Kitchen Management",
        targetType: "LOCATION",
        targetValue: harbor.id,
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 8),
      },
    ],
  });

  // ---------------------------------------------------------- notifications
  await prisma.notification.createMany({
    data: [
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "SHIFT_ASSIGNED",
        title: "New shift added",
        body: `You are scheduled at Downtown Bistro on ${addDaysISO(nextWeek, 0)} at 4:00 PM.`,
        href: "/app/schedule",
        createdAt: new Date(Date.now() - 1000 * 60 * 45),
      },
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "SCHEDULE_PUBLISHED",
        title: "Next week's schedule is published",
        body: "Your shifts for the week starting Monday are now available.",
        href: "/app/schedule",
        readAt: new Date(Date.now() - 1000 * 60 * 60 * 30),
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 34),
      },
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "SWAP_UPDATE",
        title: "Luis Ortega requested a shift swap",
        body: "They asked to take over one of your Saturday shifts. Review the request when you can.",
        href: "/app/swaps",
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 6),
      },
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "TIME_OFF_APPROVED",
        title: "Time off approved",
        body: "Your personal leave request was approved by Alex Rivera.",
        href: "/app/time-off",
        readAt: new Date(Date.now() - 1000 * 60 * 60 * 50),
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 52),
      },
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "ANNOUNCEMENT",
        title: "Holiday schedule is live",
        body: "Review your December 21–27 shifts and plan around the holidays.",
        href: "/app",
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 20),
      },
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "ATTENDANCE",
        title: "Attendance summary ready",
        body: "Your clock-in records for last week are available to review.",
        href: "/app/attendance",
        readAt: new Date(Date.now() - 1000 * 60 * 60 * 80),
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 82),
      },
      {
        organizationId: org.id,
        employeeId: maya.id,
        type: "ATTENDANCE_CORRECTION",
        title: "Attendance correction approved",
        body: "Your clock-in correction was approved and applied. The original value stays in the audit history.",
        href: "/app/attendance",
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 30),
      },
    ],
  });

  // Seeded notifications are already delivered; add one failed delivery so the
  // manager failure view has a real row to show.
  await prisma.notification.updateMany({
    where: { organizationId: org.id },
    data: { deliveryStatus: "DELIVERED", deliveredAt: new Date() },
  });
  const failedNotification = await prisma.notification.create({
    data: {
      organizationId: org.id,
      employeeId: luis.id,
      type: "SHIFT_REMINDER",
      title: "Shift reminder (delivery failed)",
      body: "Seeded example of a reminder that could not be delivered.",
      href: "/app/shifts",
      deliveryStatus: "FAILED",
      attempts: 5,
      lastError: "Simulated write failure for the failure view.",
      relatedEntityType: "SHIFT",
      relatedEntityId: "seed-failed-delivery",
    },
  });
  await prisma.notificationDeliveryLog.createMany({
    data: Array.from({ length: 5 }, (_, index) => ({
      notificationId: failedNotification.id,
      attemptNumber: index + 1,
      status: "FAILED",
      errorMessage: "Simulated write failure for the failure view.",
      attemptedAt: new Date(Date.now() - (5 - index) * 60_000),
    })),
  });

  const mayaUser = await prisma.user.findUnique({ where: { email: "maya.chen@rea-demo.test" } });
  if (mayaUser) {
    await prisma.notificationPreference.create({
      data: { userId: mayaUser.id, notificationType: "SHIFT_REMINDER", inAppEnabled: false },
    });
  }

  // ─── Phase 13: pay periods, overtime policy, timesheets ──────────────────
  console.log("Building timesheets…");
  const policyEffectiveFrom = zonedTimeToUtc(addDaysISO(lastWeek, -60), 0, 0, ORG_TZ);
  const overtimePolicy = await prisma.overtimePolicy.create({
    data: {
      organizationId: org.id,
      name: "Standard overtime",
      dailyThresholdMinutes: 450, // 7.5h — long hotel shifts produce visible overtime
      weeklyThresholdMinutes: 40 * 60,
      multiplier: 1.5,
      roundingRule: "NEAREST_15",
      graceMinutes: 7,
      breakDeductionRule: "UNPAID_ONLY",
      overnightBusinessDateRule: "START_DATE",
      gapThresholdMinutes: 240,
      effectiveFrom: policyEffectiveFrom,
    },
  });

  const currentPeriod = await prisma.payPeriod.create({
    data: {
      organizationId: org.id,
      startDate: thisWeek,
      endDate: addDaysISO(thisWeek, 6),
      status: "OPEN",
    },
  });
  const previousPeriod = await prisma.payPeriod.create({
    data: {
      organizationId: org.id,
      startDate: lastWeek,
      endDate: addDaysISO(lastWeek, 6),
      status: "OPEN",
    },
  });

  const rules: TimesheetPolicyRules[] = [
    {
      id: overtimePolicy.id,
      name: overtimePolicy.name,
      dailyThresholdMinutes: overtimePolicy.dailyThresholdMinutes,
      weeklyThresholdMinutes: overtimePolicy.weeklyThresholdMinutes,
      multiplier: overtimePolicy.multiplier,
      roundingRule: "NEAREST_15",
      graceMinutes: overtimePolicy.graceMinutes,
      breakDeductionRule: "UNPAID_ONLY",
      overnightBusinessDateRule: "START_DATE",
      gapThresholdMinutes: overtimePolicy.gapThresholdMinutes,
      effectiveFrom: overtimePolicy.effectiveFrom,
      effectiveTo: null,
    },
  ];

  const allAttendance = await prisma.attendanceRecord.findMany({
    where: { organizationId: org.id },
    include: { breaks: { include: { breakType: true } }, shift: true },
  });
  let seededEntries = 0;
  for (const employee of Object.values(employees)) {
    const timezone = employee.timezone;
    const punches: TimesheetPunch[] = allAttendance
      .filter((record) => record.employeeId === employee.id)
      .map((record) => ({
        id: record.id,
        clockInAt: record.clockInAt,
        clockOutAt: record.clockOutAt,
        scheduledStartAt: record.scheduledStartAt ?? record.shift?.startAt ?? null,
        scheduledEndAt: record.scheduledEndAt ?? record.shift?.endAt ?? null,
        scheduledBreakMinutes: record.shift?.breakMinutes ?? 0,
        breaks: record.breaks.map((entry) => ({
          startedAt: entry.startedAt,
          endedAt: entry.endedAt,
          paid: entry.breakType?.paid ?? false,
        })),
      }));
    if (punches.length === 0) continue;

    const days = calculateTimesheet({ punches, timezone, policies: rules });
    for (const period of [previousPeriod, currentPeriod]) {
      const inPeriod = days.filter(
        (day) => day.businessDate >= period.startDate && day.businessDate <= period.endDate,
      );
      for (const day of inPeriod) {
        const previousWeek = period.id === previousPeriod.id;
        const approved = previousWeek && [maya.id, luis.id, devon.id].includes(employee.id);
        const pending = previousWeek && [priya.id, nina.id].includes(employee.id);
        const entry = await prisma.timesheetEntry.create({
          data: {
            organizationId: org.id,
            employeeId: employee.id,
            payPeriodId: period.id,
            businessDate: day.businessDate,
            sourceAttendanceIds: day.sourceAttendanceIds,
            regularMinutes: day.regularMinutes,
            overtimeMinutes: day.overtimeMinutes,
            breakMinutesDeducted: day.breakMinutesDeducted,
            status: approved ? "APPROVED" : pending ? "PENDING_REVIEW" : "DRAFT",
            calculationVersion: CALCULATION_VERSION,
            policyId: overtimePolicy.id,
            policySnapshot: day.policySnapshot,
            missingPunchFlag: day.missingPunchFlag,
            missingPunchNote: day.missingPunchNote,
            longGapFlag: day.longGapFlag,
            approvedAt: approved ? new Date(Date.now() - 1000 * 60 * 60 * 30) : null,
            approvedById: null,
            approvedByName: approved ? "Alex Rivera" : null,
            employeeFlagNote:
              approved && employee.id === maya.id && day.businessDate === inPeriod[inPeriod.length - 1].businessDate
                ? "I clocked in early but the record starts at 10:00."
                : null,
            employeeFlaggedAt:
              approved && employee.id === maya.id && day.businessDate === inPeriod[inPeriod.length - 1].businessDate
                ? new Date(Date.now() - 1000 * 60 * 60 * 20)
                : null,
          },
        });
        seededEntries += 1;
        await prisma.timesheetAuditLog.create({
          data: {
            organizationId: org.id,
            timesheetEntryId: entry.id,
            actorId: null,
            actorName: "System",
            action: TIMESHEET_ACTIONS.CALCULATED,
            newValue: `regular ${day.regularMinutes}m, overtime ${day.overtimeMinutes}m, break ${day.breakMinutesDeducted}m`,
            reason: "Calculated from attendance records.",
            createdAt: new Date(Date.now() - 1000 * 60 * 60 * 40),
          },
        });
        if (approved) {
          await prisma.timesheetAuditLog.create({
            data: {
              organizationId: org.id,
              timesheetEntryId: entry.id,
              actorId: null,
              actorName: "Alex Rivera",
              action: TIMESHEET_ACTIONS.APPROVED,
              oldValue: "PENDING_REVIEW",
              newValue: "APPROVED",
              reason: "Pay period review.",
              createdAt: new Date(Date.now() - 1000 * 60 * 60 * 30),
            },
          });
        }
      }
    }
  }
  console.log(`  Timesheets: ${seededEntries} daily entries across 2 pay periods`);
  console.log(`  Overtime policy: ${overtimePolicy.name} (7.5h daily / 40h weekly, 15-minute rounding)`);

  console.log("Seed complete.");
  console.log(`  Organization: ${org.name}`);
  console.log("  Sign in: maya.chen@rea-demo.test / Employee123!");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
