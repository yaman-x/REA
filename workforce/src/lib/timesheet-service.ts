import "server-only";

import type { Prisma, PrismaClient } from "@prisma/client";

import { ApiError } from "@/lib/api";
import type { EmployeeSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  CALCULATION_VERSION,
  calculateTimesheet,
  resolvePolicyForDate,
  TIMESHEET_ACTIONS,
  TIMESHEET_CSV_COLUMNS,
  TIMESHEET_STATUSES,
  totalsOf,
  type TimesheetDay,
  type TimesheetPolicyRules,
  type TimesheetPunch,
} from "@/lib/timesheet";
import { createNotification } from "@/lib/notifications";
import { addDaysISO, formatISODateMedium, isISODate, zonedTimeToUtc } from "@/lib/time";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_ENTRIES = 2000;

function requireReason(value: unknown, label = "reason"): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < 3) {
    throw new ApiError(400, `A ${label} of at least 3 characters is required.`, "validation_failed", {
      reason: "Required",
    });
  }
  if (text.length > 500) {
    throw new ApiError(400, `The ${label} must be 500 characters or fewer.`, "validation_failed");
  }
  return text;
}

function employeeTimezone(employee: {
  displayTimezone: string | null;
  primaryLocation: { timezone: string } | null;
  organization: { timezone: string };
}): string {
  return employee.displayTimezone || employee.primaryLocation?.timezone || employee.organization.timezone;
}

/* ─── Pay periods ─────────────────────────────────────────────────────────── */

export async function listPayPeriods(session: EmployeeSession) {
  return prisma.payPeriod.findMany({
    where: { organizationId: session.employee.organizationId },
    orderBy: { startDate: "desc" },
    take: 36,
    include: {
      _count: { select: { entries: true } },
    },
  });
}

export async function createPayPeriod(
  session: EmployeeSession,
  input: { startDate: unknown; endDate: unknown },
) {
  if (!isISODate(input.startDate) || !isISODate(input.endDate)) {
    throw new ApiError(400, "Start and end dates must be YYYY-MM-DD.", "validation_failed");
  }
  if (input.endDate < input.startDate) {
    throw new ApiError(400, "The end date must be on or after the start date.", "validation_failed");
  }
  const span = new Date(`${input.endDate}T12:00:00Z`).getTime() - new Date(`${input.startDate}T12:00:00Z`).getTime();
  if (span > 62 * 86_400_000) {
    throw new ApiError(400, "A pay period cannot be longer than 62 days.", "validation_failed");
  }

  const existing = await prisma.payPeriod.findFirst({
    where: {
      organizationId: session.employee.organizationId,
      startDate: input.startDate,
      endDate: input.endDate,
    },
  });
  if (existing) throw new ApiError(409, "That pay period already exists.", "pay_period_exists");

  return prisma.payPeriod.create({
    data: {
      organizationId: session.employee.organizationId,
      startDate: input.startDate,
      endDate: input.endDate,
      status: "OPEN",
    },
  });
}

export async function setPayPeriodStatus(session: EmployeeSession, id: string, status: unknown) {
  if (status !== "OPEN" && status !== "CLOSED") {
    throw new ApiError(400, "Status must be OPEN or CLOSED.", "validation_failed");
  }
  const period = await prisma.payPeriod.findFirst({
    where: { id, organizationId: session.employee.organizationId },
  });
  if (!period) throw new ApiError(404, "Pay period not found.", "not_found");
  return prisma.payPeriod.update({
    where: { id: period.id },
    data: { status, closedAt: status === "CLOSED" ? new Date() : null },
  });
}

/* ─── Overtime policies ───────────────────────────────────────────────────── */

function policyInput(input: Record<string, unknown>, organizationTimezone: string) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 80) {
    throw new ApiError(400, "Policy name must be 2 to 80 characters.", "validation_failed", {
      name: "Required",
    });
  }
  const dailyHours = input.dailyThresholdHours;
  const weeklyHours = input.weeklyThresholdHours;
  const toMinutes = (value: unknown, label: string): number | null => {
    if (value == null || value === "") return null;
    const hours = Number(value);
    if (!Number.isFinite(hours) || hours < 0 || hours > 168) {
      throw new ApiError(400, `${label} must be between 0 and 168 hours.`, "validation_failed");
    }
    return Math.round(hours * 60);
  };
  const daily = toMinutes(dailyHours, "Daily threshold");
  const weekly = toMinutes(weeklyHours, "Weekly threshold");
  if (daily == null && weekly == null) {
    throw new ApiError(400, "Set a daily threshold, a weekly threshold, or both.", "validation_failed");
  }

  const multiplier = Number(input.multiplier ?? 1.5);
  if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > 3) {
    throw new ApiError(400, "Multiplier must be between 1 and 3.", "validation_failed");
  }

  const roundingRule = String(input.roundingRule ?? "NONE");
  if (!["NONE", "NEAREST_5", "NEAREST_15", "NEAREST_30"].includes(roundingRule)) {
    throw new ApiError(400, "Unknown rounding rule.", "validation_failed");
  }
  const breakDeductionRule = String(input.breakDeductionRule ?? "UNPAID_ONLY");
  if (!["UNPAID_ONLY", "SCHEDULED", "NONE"].includes(breakDeductionRule)) {
    throw new ApiError(400, "Unknown break deduction rule.", "validation_failed");
  }
  const overnightBusinessDateRule = String(input.overnightBusinessDateRule ?? "START_DATE");
  if (!["START_DATE", "END_DATE"].includes(overnightBusinessDateRule)) {
    throw new ApiError(400, "Unknown overnight business date rule.", "validation_failed");
  }

  const graceMinutes = Math.round(Number(input.graceMinutes ?? 0));
  if (!Number.isFinite(graceMinutes) || graceMinutes < 0 || graceMinutes > 60) {
    throw new ApiError(400, "Grace must be between 0 and 60 minutes.", "validation_failed");
  }
  const gapThresholdMinutes = Math.round(Number(input.gapThresholdMinutes ?? 240));
  if (!Number.isFinite(gapThresholdMinutes) || gapThresholdMinutes < 15 || gapThresholdMinutes > 1440) {
    throw new ApiError(400, "Gap threshold must be between 15 and 1440 minutes.", "validation_failed");
  }

  const effectiveFromDate = typeof input.effectiveFrom === "string" ? input.effectiveFrom : "";
  if (!isISODate(effectiveFromDate)) {
    throw new ApiError(400, "Effective from must be a YYYY-MM-DD date.", "validation_failed");
  }
  const effectiveToDate = input.effectiveTo == null || input.effectiveTo === "" ? null : String(input.effectiveTo);
  if (effectiveToDate !== null && (!isISODate(effectiveToDate) || effectiveToDate <= effectiveFromDate)) {
    throw new ApiError(400, "Effective to must be after effective from.", "validation_failed");
  }

  return {
    name,
    dailyThresholdMinutes: daily,
    weeklyThresholdMinutes: weekly,
    multiplier,
    roundingRule,
    breakDeductionRule,
    overnightBusinessDateRule,
    graceMinutes,
    gapThresholdMinutes,
    effectiveFrom: zonedTimeToUtc(effectiveFromDate, 0, 0, organizationTimezone),
    effectiveTo: effectiveToDate ? zonedTimeToUtc(addDaysISO(effectiveToDate, 1), 0, 0, organizationTimezone) : null,
  };
}

export async function listOvertimePolicies(session: EmployeeSession) {
  return prisma.overtimePolicy.findMany({
    where: { organizationId: session.employee.organizationId },
    orderBy: { effectiveFrom: "desc" },
  });
}

export async function createOvertimePolicy(session: EmployeeSession, body: Record<string, unknown>) {
  const data = policyInput(body, session.organizationTimezone);
  return prisma.overtimePolicy.create({
    data: { ...data, organizationId: session.employee.organizationId },
  });
}

export async function updateOvertimePolicy(
  session: EmployeeSession,
  id: string,
  body: Record<string, unknown>,
) {
  const existing = await prisma.overtimePolicy.findFirst({
    where: { id, organizationId: session.employee.organizationId },
  });
  if (!existing) throw new ApiError(404, "Policy not found.", "not_found");
  const data = policyInput(body, session.organizationTimezone);
  return prisma.overtimePolicy.update({ where: { id: existing.id }, data });
}

/* ─── Calculation ─────────────────────────────────────────────────────────── */

function toRules(policy: Awaited<ReturnType<typeof listOvertimePolicies>>[number]): TimesheetPolicyRules {
  return {
    id: policy.id,
    name: policy.name,
    dailyThresholdMinutes: policy.dailyThresholdMinutes,
    weeklyThresholdMinutes: policy.weeklyThresholdMinutes,
    multiplier: policy.multiplier,
    roundingRule: policy.roundingRule as TimesheetPolicyRules["roundingRule"],
    graceMinutes: policy.graceMinutes,
    breakDeductionRule: policy.breakDeductionRule as TimesheetPolicyRules["breakDeductionRule"],
    overnightBusinessDateRule:
      policy.overnightBusinessDateRule as TimesheetPolicyRules["overnightBusinessDateRule"],
    gapThresholdMinutes: policy.gapThresholdMinutes,
    effectiveFrom: policy.effectiveFrom,
    effectiveTo: policy.effectiveTo,
  };
}

const ATTENDANCE_INCLUDE = {
  breaks: { include: { breakType: true } },
  shift: true,
} satisfies Prisma.AttendanceRecordInclude;

type AttendanceWithBreaks = Prisma.AttendanceRecordGetPayload<{ include: typeof ATTENDANCE_INCLUDE }>;

function toPunch(record: AttendanceWithBreaks): TimesheetPunch {
  return {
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
  };
}

export type RecalculateResult = {
  payPeriodId: string;
  daysProcessed: number;
  entriesCreated: number;
  entriesUpdated: number;
  entriesUnchanged: number;
  lockedSkipped: number;
  removed: number;
  employees: number;
  missingPunchEntries: number;
};

/**
 * Rebuild timesheet entries from attendance. Upsert keyed on
 * (employee, pay period, business date), so running it twice changes nothing.
 * Approved entries are never touched.
 */
export async function recalculateTimesheets(
  session: EmployeeSession,
  input: { payPeriodId?: unknown; employeeId?: unknown },
): Promise<RecalculateResult> {
  const organizationId = session.employee.organizationId;
  const payPeriodId = typeof input.payPeriodId === "string" ? input.payPeriodId : "";
  if (!payPeriodId) throw new ApiError(400, "A pay period is required.", "validation_failed");

  const period = await prisma.payPeriod.findFirst({ where: { id: payPeriodId, organizationId } });
  if (!period) throw new ApiError(404, "Pay period not found.", "not_found");
  if (period.status === "CLOSED") {
    throw new ApiError(409, "This pay period is closed. Reopen it before recalculating.", "pay_period_closed");
  }

  const policies = await prisma.overtimePolicy.findMany({
    where: { organizationId },
    orderBy: { effectiveFrom: "asc" },
  });
  if (policies.length === 0) {
    throw new ApiError(409, "Create an overtime policy before calculating timesheets.", "no_policy");
  }
  const rules = policies.map(toRules);

  const employeeFilter = typeof input.employeeId === "string" && input.employeeId ? input.employeeId : null;
  if (employeeFilter) {
    const exists = await prisma.employee.findFirst({ where: { id: employeeFilter, organizationId } });
    if (!exists) throw new ApiError(404, "Employee not found.", "not_found");
  }

  const records = await prisma.attendanceRecord.findMany({
    where: {
      organizationId,
      ...(employeeFilter ? { employeeId: employeeFilter } : {}),
      businessDate: { gte: addDaysISO(period.startDate, -1), lte: addDaysISO(period.endDate, 1) },
    },
    include: ATTENDANCE_INCLUDE,
    take: 20000,
  });

  const employeeIds = [...new Set(records.map((record) => record.employeeId))];
  const employees = await prisma.employee.findMany({
    where: { id: { in: employeeIds }, organizationId },
    include: { primaryLocation: true, organization: true },
  });
  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));

  const result: RecalculateResult = {
    payPeriodId: period.id,
    daysProcessed: 0,
    entriesCreated: 0,
    entriesUpdated: 0,
    entriesUnchanged: 0,
    lockedSkipped: 0,
    removed: 0,
    employees: 0,
    missingPunchEntries: 0,
  };

  await prisma.$transaction(
    async (tx) => {
      // Serialize recalculation per pay period. Two managers (or a manager and a
      // scheduler) recalculating at the same moment must not race the unique
      // (employee, period, business date) key.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`timesheet-recalc:${period.id}`}))`;
      for (const employee of employees) {
      const timezone = employeeTimezone(employee);
      const punches = records
        .filter((record) => record.employeeId === employee.id)
        .map(toPunch);
      if (punches.length === 0) continue;

      const days = calculateTimesheet({ punches, timezone, policies: rules });
      const inPeriod = days.filter(
        (day) => day.businessDate >= period.startDate && day.businessDate <= period.endDate,
      );
      result.employees += 1;
      result.daysProcessed += inPeriod.length;

      const existing = await tx.timesheetEntry.findMany({
        where: { employeeId: employee.id, payPeriodId: period.id },
      });
      const existingByDate = new Map(existing.map((entry) => [entry.businessDate, entry]));
      const seen = new Set<string>();

      for (const day of inPeriod) {
        seen.add(day.businessDate);
        const current = existingByDate.get(day.businessDate);
        if (current?.status === TIMESHEET_STATUSES.APPROVED) {
          result.lockedSkipped += 1;
          continue;
        }
        const values = {
          sourceAttendanceIds: day.sourceAttendanceIds,
          regularMinutes: day.regularMinutes,
          overtimeMinutes: day.overtimeMinutes,
          breakMinutesDeducted: day.breakMinutesDeducted,
          missingPunchFlag: day.missingPunchFlag,
          missingPunchNote: day.missingPunchNote,
          longGapFlag: day.longGapFlag,
          calculationVersion: CALCULATION_VERSION,
          policyId: day.policyId,
          policySnapshot: day.policySnapshot,
          calculatedAt: new Date(),
        };
        if (day.missingPunchFlag) result.missingPunchEntries += 1;

        if (!current) {
          const created = await tx.timesheetEntry.create({
            data: {
              ...values,
              organizationId,
              employeeId: employee.id,
              payPeriodId: period.id,
              businessDate: day.businessDate,
              status: TIMESHEET_STATUSES.DRAFT,
            },
          });
          await audit(tx, created, session, TIMESHEET_ACTIONS.CALCULATED, {
            reason: "Calculated from attendance records.",
            newValue: summaryOf(day),
          });
          result.entriesCreated += 1;
          continue;
        }

        const changed =
          current.regularMinutes !== values.regularMinutes ||
          current.overtimeMinutes !== values.overtimeMinutes ||
          current.breakMinutesDeducted !== values.breakMinutesDeducted ||
          current.missingPunchFlag !== values.missingPunchFlag ||
          current.sourceAttendanceIds.join(",") !== values.sourceAttendanceIds.join(",") ||
          current.policyId !== values.policyId;

        await tx.timesheetEntry.update({ where: { id: current.id }, data: values });
        if (changed) {
          await audit(tx, current, session, TIMESHEET_ACTIONS.CALCULATED, {
            reason: "Recalculated from attendance records.",
            oldValue: summaryOf(current),
            newValue: summaryOf({
              workedMinutes: day.workedMinutes,
              regularMinutes: day.regularMinutes,
              overtimeMinutes: day.overtimeMinutes,
              breakMinutesDeducted: day.breakMinutesDeducted,
            }),
          });
          result.entriesUpdated += 1;
        } else {
          result.entriesUnchanged += 1;
        }
      }

      // Draft rows whose attendance disappeared are removed. Reviewed rows are
      // left for a manager to decide.
      const stale = existing.filter(
        (entry) => !seen.has(entry.businessDate) && entry.status === TIMESHEET_STATUSES.DRAFT,
      );
      if (stale.length > 0) {
        await tx.timesheetEntry.deleteMany({ where: { id: { in: stale.map((entry) => entry.id) } } });
        result.removed += stale.length;
      }
      }
    },
    { timeout: 60_000 },
  );

  return result;
}

function summaryOf(entry: {
  workedMinutes?: number;
  regularMinutes: number;
  overtimeMinutes: number;
  breakMinutesDeducted: number;
}): string {
  const regular = entry.regularMinutes;
  const overtime = entry.overtimeMinutes;
  return `regular ${regular}m, overtime ${overtime}m, break ${entry.breakMinutesDeducted}m`;
}

async function audit(
  tx: Prisma.TransactionClient,
  entry: { id: string; organizationId: string },
  session: EmployeeSession,
  action: string,
  values: { fieldChanged?: string | null; oldValue?: string | null; newValue?: string | null; reason: string },
) {
  await tx.timesheetAuditLog.create({
    data: {
      organizationId: entry.organizationId,
      timesheetEntryId: entry.id,
      actorId: session.user.id,
      actorName: session.user.name,
      action,
      fieldChanged: values.fieldChanged ?? null,
      oldValue: values.oldValue ?? null,
      newValue: values.newValue ?? null,
      reason: values.reason,
    },
  });
}

/* ─── Manager reads ───────────────────────────────────────────────────────── */

export async function getManagerTimesheets(
  session: EmployeeSession,
  filters: { payPeriodId?: string; employeeId?: string; status?: string },
) {
  const organizationId = session.employee.organizationId;
  const periods = await listPayPeriods(session);
  const selected =
    periods.find((period) => period.id === filters.payPeriodId) ??
    periods.find((period) => period.status === "OPEN") ??
    periods[0] ??
    null;

  const employees = await prisma.employee.findMany({
    where: { organizationId, status: { not: "TERMINATED" } },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    select: { id: true, firstName: true, lastName: true, employeeCode: true },
  });

  if (!selected) {
    return {
      periods,
      selectedPeriod: null,
      employees,
      entries: [],
      summary: { pending: 0, approved: 0, rejected: 0, drafts: 0, flagged: 0, missing: 0, totalOvertimeMinutes: 0, totalRegularMinutes: 0 },
    };
  }

  const entries = await prisma.timesheetEntry.findMany({
    where: {
      organizationId,
      payPeriodId: selected.id,
      ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
    },
    orderBy: [{ employee: { lastName: "asc" } }, { businessDate: "asc" }],
    take: MAX_ENTRIES,
    include: {
      employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
    },
  });

  const all = await prisma.timesheetEntry.findMany({
    where: { organizationId, payPeriodId: selected.id },
    select: {
      status: true,
      employeeFlagNote: true,
      missingPunchFlag: true,
      regularMinutes: true,
      overtimeMinutes: true,
    },
  });

  return {
    periods,
    selectedPeriod: selected,
    employees,
    entries,
    summary: {
      pending: all.filter((entry) => entry.status === TIMESHEET_STATUSES.PENDING_REVIEW).length,
      approved: all.filter((entry) => entry.status === TIMESHEET_STATUSES.APPROVED).length,
      rejected: all.filter((entry) => entry.status === TIMESHEET_STATUSES.REJECTED).length,
      drafts: all.filter((entry) => entry.status === TIMESHEET_STATUSES.DRAFT).length,
      flagged: all.filter((entry) => entry.employeeFlagNote).length,
      missing: all.filter((entry) => entry.missingPunchFlag).length,
      totalRegularMinutes: all.reduce((sum, entry) => sum + entry.regularMinutes, 0),
      totalOvertimeMinutes: all.reduce((sum, entry) => sum + entry.overtimeMinutes, 0),
    },
  };
}

export async function getTimesheetDetail(session: EmployeeSession, id: string) {
  const entry = await prisma.timesheetEntry.findFirst({
    where: { id, organizationId: session.employee.organizationId },
    include: {
      employee: {
        select: { id: true, firstName: true, lastName: true, employeeCode: true, displayTimezone: true },
      },
      payPeriod: true,
      policy: true,
      audit: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!entry) throw new ApiError(404, "Timesheet entry not found.", "not_found");

  const attendance = await prisma.attendanceRecord.findMany({
    where: { id: { in: entry.sourceAttendanceIds }, organizationId: entry.organizationId },
    include: ATTENDANCE_INCLUDE,
    orderBy: { clockInAt: "asc" },
  });

  return { entry, attendance: attendance.map((record) => ({ ...record, punch: toPunch(record) })) };
}

/* ─── Manager writes ──────────────────────────────────────────────────────── */

async function loadEditable(session: EmployeeSession, id: string) {
  const entry = await prisma.timesheetEntry.findFirst({
    where: { id, organizationId: session.employee.organizationId },
    include: { payPeriod: true },
  });
  if (!entry) throw new ApiError(404, "Timesheet entry not found.", "not_found");
  if (entry.payPeriod.status === "CLOSED") {
    throw new ApiError(409, "This pay period is closed.", "pay_period_closed");
  }
  return entry;
}

export async function updateTimesheet(
  session: EmployeeSession,
  id: string,
  body: Record<string, unknown>,
) {
  const entry = await loadEditable(session, id);
  if (entry.status === TIMESHEET_STATUSES.APPROVED) {
    throw new ApiError(409, "Approved timesheets are locked. Reopen it before editing.", "locked");
  }
  const reason = requireReason(body.reason);

  const readMinutes = (value: unknown, label: string): number | null => {
    if (value == null || value === "") return null;
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) {
      throw new ApiError(400, `${label} must be between 0 and 1440 minutes.`, "validation_failed");
    }
    return Math.round(minutes);
  };

  const regular = readMinutes(body.regularMinutes, "Regular minutes");
  const overtime = readMinutes(body.overtimeMinutes, "Overtime minutes");
  const breakMinutes = readMinutes(body.breakMinutesDeducted, "Break minutes");
  if (regular == null && overtime == null && breakMinutes == null) {
    throw new ApiError(400, "Nothing to update.", "validation_failed");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const changes: { field: string; from: number; to: number }[] = [];
    if (regular != null && regular !== entry.regularMinutes) {
      changes.push({ field: "regularMinutes", from: entry.regularMinutes, to: regular });
    }
    if (overtime != null && overtime !== entry.overtimeMinutes) {
      changes.push({ field: "overtimeMinutes", from: entry.overtimeMinutes, to: overtime });
    }
    if (breakMinutes != null && breakMinutes !== entry.breakMinutesDeducted) {
      changes.push({ field: "breakMinutesDeducted", from: entry.breakMinutesDeducted, to: breakMinutes });
    }
    if (changes.length === 0) {
      throw new ApiError(400, "Those values are unchanged.", "validation_failed");
    }

    const edited = await tx.timesheetEntry.updateMany({
      where: {
        id: entry.id,
        organizationId: entry.organizationId,
        status: { not: TIMESHEET_STATUSES.APPROVED },
      },
      data: {
        regularMinutes: regular ?? entry.regularMinutes,
        overtimeMinutes: overtime ?? entry.overtimeMinutes,
        breakMinutesDeducted: breakMinutes ?? entry.breakMinutesDeducted,
        status: TIMESHEET_STATUSES.PENDING_REVIEW,
        rejectionReason: null,
      },
    });
    if (edited.count !== 1) {
      throw new ApiError(409, "Approved timesheets are locked. Reopen it before editing.", "locked");
    }
    const row = await tx.timesheetEntry.findUniqueOrThrow({ where: { id: entry.id } });
    for (const change of changes) {
      await tx.timesheetAuditLog.create({
        data: {
          organizationId: entry.organizationId,
          timesheetEntryId: entry.id,
          actorId: session.user.id,
          actorName: session.user.name,
          action: TIMESHEET_ACTIONS.CORRECTED,
          fieldChanged: change.field,
          oldValue: String(change.from),
          newValue: String(change.to),
          reason,
        },
      });
    }
    return row;
  });

  return updated;
}

export async function approveTimesheet(session: EmployeeSession, id: string) {
  const entry = await loadEditable(session, id);
  if (entry.status === TIMESHEET_STATUSES.APPROVED) {
    throw new ApiError(409, "This timesheet is already approved.", "already_approved");
  }
  if (entry.status === TIMESHEET_STATUSES.REJECTED) {
    throw new ApiError(409, "Correct the rejected timesheet before approving it.", "rejected");
  }
  if (entry.missingPunchFlag) {
    throw new ApiError(409, "This entry has a missing clock-out. Fix the attendance record first.", "missing_punch");
  }

  const approved = await prisma.$transaction(async (tx) => {
    // Claim on the status read before the transaction. A second approval, or a
    // reject that races this one, must not write a second decision.
    const claimed = await tx.timesheetEntry.updateMany({
      where: { id: entry.id, organizationId: entry.organizationId, status: entry.status },
      data: {
        status: TIMESHEET_STATUSES.APPROVED,
        approvedAt: new Date(),
        approvedById: session.user.id,
        approvedByName: session.user.name,
        rejectionReason: null,
      },
    });
    if (claimed.count !== 1) {
      throw new ApiError(409, "This timesheet was already processed. Refresh and try again.", "already_processed");
    }
    const row = await tx.timesheetEntry.findUniqueOrThrow({ where: { id: entry.id } });
    await audit(tx, row, session, TIMESHEET_ACTIONS.APPROVED, {
      reason: "Timesheet approved.",
      oldValue: entry.status,
      newValue: TIMESHEET_STATUSES.APPROVED,
    });
    await notify(
      tx,
      entry.organizationId,
      entry.employeeId,
      "TIMESHEET_APPROVED",
      "Timesheet approved",
      `Your timesheet for ${formatISODateMedium(entry.businessDate)} was approved.`,
      "/app/timesheets",
      entry.id,
      "approved",
    );
    return row;
  });

  return approved;
}

export async function rejectTimesheet(session: EmployeeSession, id: string, body: Record<string, unknown>) {
  const entry = await loadEditable(session, id);
  if (entry.status === TIMESHEET_STATUSES.APPROVED) {
    throw new ApiError(409, "Approved timesheets cannot be rejected. Reopen it first.", "locked");
  }
  const reason = requireReason(body.reason, "explanation");

  const rejected = await prisma.$transaction(async (tx) => {
    const claimed = await tx.timesheetEntry.updateMany({
      where: { id: entry.id, organizationId: entry.organizationId, status: entry.status },
      data: { status: TIMESHEET_STATUSES.REJECTED, rejectedAt: new Date(), rejectionReason: reason },
    });
    if (claimed.count !== 1) {
      throw new ApiError(409, "This timesheet was already processed. Refresh and try again.", "already_processed");
    }
    const row = await tx.timesheetEntry.findUniqueOrThrow({ where: { id: entry.id } });
    await audit(tx, row, session, TIMESHEET_ACTIONS.REJECTED, {
      reason,
      oldValue: entry.status,
      newValue: TIMESHEET_STATUSES.REJECTED,
    });
    await notify(
      tx,
      entry.organizationId,
      entry.employeeId,
      "TIMESHEET_REJECTED",
      "Timesheet needs correction",
      `${formatISODateMedium(entry.businessDate)}: ${reason}`,
      "/app/timesheets",
      entry.id,
      `rejected-${row.rejectedAt?.getTime() ?? Date.now()}`,
    );
    return row;
  });

  return rejected;
}

export async function reopenTimesheet(session: EmployeeSession, id: string, body: Record<string, unknown>) {
  const entry = await loadEditable(session, id);
  if (entry.status !== TIMESHEET_STATUSES.APPROVED) {
    throw new ApiError(409, "Only approved timesheets can be reopened.", "not_approved");
  }
  const reason = requireReason(body.reason);

  const reopened = await prisma.$transaction(async (tx) => {
    const claimed = await tx.timesheetEntry.updateMany({
      where: { id: entry.id, organizationId: entry.organizationId, status: TIMESHEET_STATUSES.APPROVED },
      data: { status: TIMESHEET_STATUSES.PENDING_REVIEW, reopenedAt: new Date(), approvedAt: null },
    });
    if (claimed.count !== 1) {
      throw new ApiError(409, "This timesheet is no longer approved.", "not_approved");
    }
    const row = await tx.timesheetEntry.findUniqueOrThrow({ where: { id: entry.id } });
    await audit(tx, row, session, TIMESHEET_ACTIONS.REOPENED, {
      reason,
      oldValue: TIMESHEET_STATUSES.APPROVED,
      newValue: TIMESHEET_STATUSES.PENDING_REVIEW,
    });
    return row;
  });

  return reopened;
}

export async function flagTimesheet(session: EmployeeSession, id: string, body: Record<string, unknown>) {
  const note = requireReason(body.note, "note");
  const entry = await prisma.timesheetEntry.findFirst({
    where: { id, organizationId: session.employee.organizationId, employeeId: session.employee.id },
  });
  if (!entry) throw new ApiError(404, "Timesheet entry not found.", "not_found");

  const flagged = await prisma.$transaction(async (tx) => {
    const row = await tx.timesheetEntry.update({
      where: { id: entry.id },
      data: { employeeFlagNote: note, employeeFlaggedAt: new Date() },
    });
    await audit(tx, row, session, TIMESHEET_ACTIONS.FLAGGED, {
      reason: note,
      newValue: note,
    });
    if (session.employee.managerId) {
      await notify(
        tx,
        entry.organizationId,
        session.employee.managerId,
        "TIMESHEET_FLAGGED",
        "Timesheet discrepancy flagged",
        `${session.user.name} flagged ${formatISODateMedium(entry.businessDate)}: ${note}`,
        `/app/manage/timesheets/${entry.id}`,
        entry.id,
        `flagged-${row.employeeFlaggedAt?.getTime() ?? Date.now()}`,
      );
    }
    return row;
  });

  return flagged;
}

/* ─── Employee reads ──────────────────────────────────────────────────────── */

export async function getEmployeeTimesheets(session: EmployeeSession) {
  const entries = await prisma.timesheetEntry.findMany({
    where: { organizationId: session.employee.organizationId, employeeId: session.employee.id },
    orderBy: { businessDate: "desc" },
    take: 400,
    include: { payPeriod: true },
  });

  const periods = await prisma.payPeriod.findMany({
    where: { organizationId: session.employee.organizationId },
    orderBy: { startDate: "desc" },
    take: 24,
  });

  return {
    periods: periods.map((period) => {
      const rows = entries.filter((entry) => entry.payPeriodId === period.id);
      const totals = rows.reduce(
        (acc, entry) => ({
          regularMinutes: acc.regularMinutes + entry.regularMinutes,
          overtimeMinutes: acc.overtimeMinutes + entry.overtimeMinutes,
          breakMinutesDeducted: acc.breakMinutesDeducted + entry.breakMinutesDeducted,
        }),
        { regularMinutes: 0, overtimeMinutes: 0, breakMinutesDeducted: 0 },
      );
      return { ...period, entries: rows, totals };
    }),
    entries,
  };
}

/* ─── Export ──────────────────────────────────────────────────────────────── */

export async function exportApprovedCsv(session: EmployeeSession, payPeriodId: string) {
  const period = await prisma.payPeriod.findFirst({
    where: { id: payPeriodId, organizationId: session.employee.organizationId },
  });
  if (!period) throw new ApiError(404, "Pay period not found.", "not_found");

  const entries = await prisma.timesheetEntry.findMany({
    where: {
      organizationId: session.employee.organizationId,
      payPeriodId: period.id,
      status: TIMESHEET_STATUSES.APPROVED,
    },
    orderBy: [{ employee: { employeeCode: "asc" } }, { businessDate: "asc" }],
    include: {
      employee: { select: { employeeCode: true, firstName: true, lastName: true } },
    },
  });

  const hours = (minutes: number) => (minutes / 60).toFixed(2);
  const escape = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

  const lines = [TIMESHEET_CSV_COLUMNS.join(",")];
  for (const entry of entries) {
    lines.push(
      [
        entry.employee.employeeCode,
        `${entry.employee.firstName} ${entry.employee.lastName}`,
        period.startDate,
        period.endDate,
        entry.businessDate,
        hours(entry.regularMinutes),
        hours(entry.overtimeMinutes),
        String(entry.breakMinutesDeducted),
        hours(entry.regularMinutes + entry.overtimeMinutes),
        entry.status,
        entry.policySnapshot ? (JSON.parse(entry.policySnapshot).name as string) : "",
        String(entry.calculationVersion),
        entry.calculatedAt.toISOString(),
        entry.approvedAt ? entry.approvedAt.toISOString() : "",
        entry.approvedByName ?? "",
      ]
        .map((value) => escape(value))
        .join(","),
    );
  }

  return {
    filename: `timesheets-${period.startDate}-to-${period.endDate}.csv`,
    csv: `${lines.join("\n")}\n`,
    rows: entries.length,
  };
}

async function notify(
  client: DbClient,
  organizationId: string,
  employeeId: string,
  type: string,
  title: string,
  body: string,
  href: string,
  relatedEntityId: string,
  version: string,
) {
  await createNotification(client, {
    organizationId,
    employeeId,
    type,
    title,
    body,
    href,
    relatedEntityType: "TIMESHEET",
    relatedEntityId,
    version,
  });
}

export { resolvePolicyForDate, totalsOf, calculateTimesheet };
export type { TimesheetDay };
