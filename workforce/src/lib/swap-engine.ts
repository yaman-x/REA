/**
 * Shift-swap eligibility rules
 * ----------------------------
 * Pure functions. The caller resolves the shift, the replacement employee, both
 * schedules and the organization policy from the database, then passes plain
 * values in. No function here trusts a client-supplied employee or location ID.
 *
 * A swap is an assignment, so the same availability rules apply. On top of
 * availability this module checks location permission, position and department
 * eligibility, overlapping assignments, the configured rest period and the
 * configured weekly hour cap.
 */
import {
  evaluateShiftAvailability,
  type ApprovedTimeOff,
  type DatedAvailability,
  type WeeklyAvailability,
} from "@/lib/scheduling";
import { addDaysISO, paidMinutes, startOfWeekISO } from "@/lib/time";

export type SwapShift = {
  id: string;
  employeeId: string;
  businessDate: string;
  startAt: Date;
  endAt: Date;
  breakMinutes: number;
  status: string;
  locationId: string;
  departmentId: string | null;
  positionId: string | null;
};

export type SwapEmployee = {
  id: string;
  name: string;
  status: string;
  positionId: string | null;
  departmentId: string | null;
  locationIds: string[];
  timeZone: string;
  weekly: WeeklyAvailability[];
  exceptions: DatedAvailability[];
  approvedTimeOff: ApprovedTimeOff[];
};

export type SwapPolicy = {
  minimumRestMinutes: number;
  maxWeeklyMinutes: number;
  timeOffBlocksAssignment: boolean;
};

export type SwapConflictCode =
  | "SHIFT_CANCELLED"
  | "SHIFT_PAST"
  | "SCHEDULE_LOCKED"
  | "EMPLOYEE_INACTIVE"
  | "LOCATION_NOT_AUTHORIZED"
  | "POSITION_MISMATCH"
  | "DEPARTMENT_MISMATCH"
  | "AVAILABILITY"
  | "OVERLAP"
  | "REST_PERIOD"
  | "MAX_HOURS"
  | "EXCHANGE_SHIFT_INVALID";

export type SwapConflict = {
  code: SwapConflictCode;
  message: string;
  shiftId?: string;
};

export type SideEvaluation = {
  allowed: boolean;
  conflicts: SwapConflict[];
};

function conflict(code: SwapConflictCode, message: string, shiftId?: string): SwapConflict {
  return { code, message, ...(shiftId ? { shiftId } : {}) };
}

/** Paid minutes of every scheduled shift that falls in the target's business week. */
export function weeklyScheduledMinutes(shifts: SwapShift[], target: SwapShift): number {
  const weekStart = startOfWeekISO(target.businessDate);
  const weekEnd = addDaysISO(weekStart, 6);
  const minutes = shifts
    .filter(
      (shift) =>
        shift.status === "SCHEDULED" &&
        shift.businessDate >= weekStart &&
        shift.businessDate <= weekEnd,
    )
    .reduce((total, shift) => total + paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes), 0);
  return minutes + paidMinutes(target.startAt, target.endAt, target.breakMinutes);
}

/**
 * Check that one employee may take one shift.
 *
 * `otherShifts` must be the employee's other scheduled shifts inside the
 * overlap/rest window. Shifts the employee gives away in the same swap must be
 * removed by the caller before calling this function.
 */
export function evaluateReplacementSide(input: {
  targetShift: SwapShift;
  candidate: SwapEmployee;
  otherShifts: SwapShift[];
  schedulePublished: boolean;
  policy: SwapPolicy;
  now: Date;
}): SideEvaluation {
  const { targetShift, candidate, otherShifts, policy, now } = input;
  const conflicts: SwapConflict[] = [];

  if (targetShift.status !== "SCHEDULED") {
    conflicts.push(conflict("SHIFT_CANCELLED", "This shift is cancelled."));
  }
  if (targetShift.startAt.getTime() <= now.getTime()) {
    conflicts.push(conflict("SHIFT_PAST", "This shift has already started or finished."));
  }
  if (!input.schedulePublished) {
    conflicts.push(conflict("SCHEDULE_LOCKED", "The schedule for this shift is not published."));
  }
  if (candidate.status !== "ACTIVE") {
    conflicts.push(conflict("EMPLOYEE_INACTIVE", `${candidate.name} is not an active employee.`));
  }
  if (!candidate.locationIds.includes(targetShift.locationId)) {
    conflicts.push(
      conflict("LOCATION_NOT_AUTHORIZED", `${candidate.name} is not assigned to this location.`),
    );
  }
  if (targetShift.positionId && candidate.positionId !== targetShift.positionId) {
    conflicts.push(
      conflict("POSITION_MISMATCH", `${candidate.name} does not hold the required position for this shift.`),
    );
  }
  if (targetShift.departmentId && candidate.departmentId !== targetShift.departmentId) {
    conflicts.push(
      conflict("DEPARTMENT_MISMATCH", `${candidate.name} is not in the required department for this shift.`),
    );
  }

  const availability = evaluateShiftAvailability({
    shift: targetShift,
    timeZone: candidate.timeZone,
    weekly: candidate.weekly,
    exceptions: candidate.exceptions,
    approvedTimeOff: candidate.approvedTimeOff,
    timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
  });
  for (const item of availability.conflicts) {
    conflicts.push(conflict("AVAILABILITY", item.message));
  }

  for (const other of otherShifts) {
    if (other.status !== "SCHEDULED") continue;
    const overlaps =
      other.startAt.getTime() < targetShift.endAt.getTime() &&
      other.endAt.getTime() > targetShift.startAt.getTime();
    if (overlaps) {
      conflicts.push(
        conflict(
          "OVERLAP",
          `${candidate.name} already has a shift on ${targetShift.businessDate} that overlaps this one.`,
          other.id,
        ),
      );
      continue;
    }

    if (policy.minimumRestMinutes > 0) {
      const gapMinutes =
        other.endAt.getTime() <= targetShift.startAt.getTime()
          ? (targetShift.startAt.getTime() - other.endAt.getTime()) / 60000
          : (other.startAt.getTime() - targetShift.endAt.getTime()) / 60000;
      if (gapMinutes >= 0 && gapMinutes < policy.minimumRestMinutes) {
        conflicts.push(
          conflict(
            "REST_PERIOD",
            `${candidate.name} would have less than ${Math.round(
              policy.minimumRestMinutes / 60,
            )} hours of rest around this shift.`,
            other.id,
          ),
        );
      }
    }
  }

  if (policy.maxWeeklyMinutes > 0) {
    const minutes = weeklyScheduledMinutes(otherShifts, targetShift);
    if (minutes > policy.maxWeeklyMinutes) {
      conflicts.push(
        conflict(
          "MAX_HOURS",
          `${candidate.name} would work more than ${Math.round(
            policy.maxWeeklyMinutes / 60,
          )} hours in that week.`,
        ),
      );
    }
  }

  return { allowed: conflicts.length === 0, conflicts };
}

/** Every conflict a direct exchange must satisfy, in both directions. */
export function evaluateExchangeSides(input: {
  offeredShift: SwapShift;
  offeredSchedulePublished: boolean;
  offeredOwner: SwapEmployee;
  offeredOwnerOtherShifts: SwapShift[];
  exchangeShift: SwapShift;
  exchangeSchedulePublished: boolean;
  replacement: SwapEmployee;
  replacementOtherShifts: SwapShift[];
  policy: SwapPolicy;
  now: Date;
}): { allowed: boolean; offeredConflicts: SwapConflict[]; exchangeConflicts: SwapConflict[] } {
  const replacementTakesOffered = evaluateReplacementSide({
    targetShift: input.offeredShift,
    candidate: input.replacement,
    otherShifts: input.replacementOtherShifts,
    schedulePublished: input.offeredSchedulePublished,
    policy: input.policy,
    now: input.now,
  });
  const ownerTakesExchange = evaluateReplacementSide({
    targetShift: input.exchangeShift,
    candidate: input.offeredOwner,
    otherShifts: input.offeredOwnerOtherShifts,
    schedulePublished: input.exchangeSchedulePublished,
    policy: input.policy,
    now: input.now,
  });

  return {
    allowed: replacementTakesOffered.allowed && ownerTakesExchange.allowed,
    offeredConflicts: replacementTakesOffered.conflicts,
    exchangeConflicts: ownerTakesExchange.conflicts,
  };
}

/** Human-readable confirmation for the employee review step. */
export function swapConfirmation(type: string, shiftDate: string, colleagueName: string | null): string {
  if (type === "DIRECT_EXCHANGE") {
    return `You will give up your ${shiftDate} shift and take ${colleagueName ?? "your colleague"}'s shift in return. A manager must approve before the change takes effect.`;
  }
  return `You will offer your ${shiftDate} shift to ${colleagueName ?? "eligible colleagues"}. A manager must approve before the change takes effect.`;
}
