/**
 * Availability-aware assignment checks
 * ------------------------------------
 * Pure functions shared by the manager UI, the assignment API and the seed
 * script. Nothing here reads the request body or trusts an employee ID: the
 * caller resolves the employee, their availability and the shift, then passes
 * plain values in.
 *
 * Wall-clock comparisons always use the employee's display timezone and the
 * `Intl` helpers, so an overnight shift is checked against the availability of
 * both dates it touches, across DST transitions and across locations.
 */
import {
  AVAILABILITY_ENFORCEMENT,
  AVAILABILITY_CHECK_STATUSES,
  type AvailabilityCheckStatus,
  type AvailabilityEnforcement,
} from "@/lib/domain";
import {
  businessDate,
  dateRangeISO,
  formatISODateShort,
  minutesSinceMidnight,
  weekdayIndex,
} from "@/lib/time";

export type WeeklyAvailability = {
  dayOfWeek: number;
  isAvailable: boolean;
  startMinute: number | null;
  endMinute: number | null;
};

export type DatedAvailability = {
  date: string;
  isAvailable: boolean;
  startMinute: number | null;
  endMinute: number | null;
};

export type ApprovedTimeOff = {
  startDate: string;
  endDate: string;
  typeName?: string | null;
};

export type ShiftForAvailability = {
  businessDate: string;
  startAt: Date;
  endAt: Date;
};

export type AvailabilityConflictCode = "UNAVAILABLE_DAY" | "OUTSIDE_WINDOW" | "APPROVED_TIME_OFF";

export type AvailabilityConflict = {
  date: string;
  code: AvailabilityConflictCode;
  message: string;
};

export type AvailabilityEvaluation = {
  status: "OK" | "CONFLICT";
  conflicts: AvailabilityConflict[];
};

export type AvailabilityPolicy = {
  availabilityEnforcement: string;
  allowOverride?: boolean;
  requireOverrideNote?: boolean;
  timeOffBlocksAssignment?: boolean;
};

export type AssignmentDecision = {
  allowed: boolean;
  status: AvailabilityCheckStatus;
  conflicts: AvailabilityConflict[];
  overrideApplied: boolean;
  mode: AvailabilityEnforcement;
};

function normalizedMode(value: string): AvailabilityEnforcement {
  if (value === AVAILABILITY_ENFORCEMENT.WARN) return AVAILABILITY_ENFORCEMENT.WARN;
  if (value === AVAILABILITY_ENFORCEMENT.OFF) return AVAILABILITY_ENFORCEMENT.OFF;
  return AVAILABILITY_ENFORCEMENT.STRICT;
}

function windowLabel(startMinute: number | null, endMinute: number | null): string {
  if (startMinute == null || endMinute == null) return "all day";
  const label = (minutes: number) => {
    const m = ((minutes % 1440) + 1440) % 1440;
    const h24 = Math.floor(m / 60);
    const suffix = h24 < 12 ? "AM" : "PM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m % 60).padStart(2, "0")} ${suffix}`;
  };
  return `${label(startMinute)} – ${label(endMinute)}`;
}

/**
 * Compare one shift with the employee's weekly pattern, dated exceptions and
 * approved time off.
 *
 * Rules:
 *  - A dated exception replaces the recurring pattern for that date.
 *  - Missing weekly rows and "available" rows without times mean all day.
 *  - Every calendar date the shift touches is checked, so a 22:00–06:00 shift
 *    is checked against Thursday 22:00–24:00 and Friday 00:00–06:00.
 *  - Approved time off blocks a date when the organization policy enables it.
 */
export function evaluateShiftAvailability(input: {
  shift: ShiftForAvailability;
  timeZone: string;
  weekly: WeeklyAvailability[];
  exceptions?: DatedAvailability[];
  approvedTimeOff?: ApprovedTimeOff[];
  timeOffBlocksAssignment?: boolean;
}): AvailabilityEvaluation {
  const { shift, timeZone, weekly, exceptions = [], approvedTimeOff = [] } = input;
  const timeOffBlocks = input.timeOffBlocksAssignment !== false;

  const conflicts: AvailabilityConflict[] = [];
  if (shift.endAt.getTime() <= shift.startAt.getTime()) {
    return { status: "OK", conflicts };
  }

  const weeklyByDay = new Map(weekly.map((row) => [row.dayOfWeek, row]));
  const exceptionByDate = new Map(exceptions.map((row) => [row.date, row]));
  const startDate = businessDate(shift.startAt, timeZone);
  const endDate = businessDate(shift.endAt, timeZone);

  for (const date of dateRangeISO(startDate, endDate)) {
    const startMinute = date === startDate ? minutesSinceMidnight(shift.startAt, timeZone) : 0;
    const endMinute = date === endDate ? minutesSinceMidnight(shift.endAt, timeZone) : 1440;
    // A shift that ends exactly at midnight has a zero-length segment on the
    // next date; it was already fully covered by the previous date.
    if (endMinute <= startMinute) continue;

    // Approved leave applies even when no weekly pattern is saved for the day.
    if (timeOffBlocks) {
      const timeOff = approvedTimeOff.find((row) => row.startDate <= date && row.endDate >= date);
      if (timeOff) {
        conflicts.push({
          date,
          code: "APPROVED_TIME_OFF",
          message: `${timeOff.typeName ?? "Time off"} is approved for ${formatISODateShort(date)}.`,
        });
      }
    }

    const exception = exceptionByDate.get(date);
    const window = exception ?? weeklyByDay.get(weekdayIndex(date));

    if (!window) {
      // No pattern saved for this weekday: employee is available all day.
      continue;
    }

    if (!window.isAvailable) {
      conflicts.push({
        date,
        code: "UNAVAILABLE_DAY",
        message: `Not available on ${formatISODateShort(date)}.`,
      });
    } else {
      const windowStart = window.startMinute ?? 0;
      const windowEnd = window.endMinute ?? 1440;
      if (startMinute < windowStart || endMinute > windowEnd) {
        conflicts.push({
          date,
          code: "OUTSIDE_WINDOW",
          message: `Shift on ${formatISODateShort(date)}, ${windowLabel(
            startMinute,
            endMinute,
          )}, falls outside availability ${windowLabel(windowStart, windowEnd)}.`,
        });
      }
    }
  }

  return { status: conflicts.length > 0 ? "CONFLICT" : "OK", conflicts };
}

/**
 * Apply the organization's enforcement rules to an availability evaluation.
 *
 * STRICT  — conflicts block the assignment unless a valid override is supplied.
 * WARN    — conflicts are reported but the assignment is allowed.
 * OFF     — availability is ignored for assignment decisions.
 *
 * An override is valid only when policy allows it and, if the policy requires
 * a note, the note is not blank.
 */
export function decideShiftAssignment(input: {
  evaluation: AvailabilityEvaluation;
  policy: AvailabilityPolicy;
  override?: { note?: string | null } | null;
}): AssignmentDecision {
  const mode = normalizedMode(input.policy.availabilityEnforcement);
  const conflicts = input.evaluation.conflicts;

  if (conflicts.length === 0) {
    return {
      allowed: true,
      status: AVAILABILITY_CHECK_STATUSES.OK,
      conflicts,
      overrideApplied: false,
      mode,
    };
  }

  if (mode === AVAILABILITY_ENFORCEMENT.OFF) {
    return {
      allowed: true,
      status: AVAILABILITY_CHECK_STATUSES.OK,
      conflicts,
      overrideApplied: false,
      mode,
    };
  }

  const note = input.override?.note?.trim() ?? "";
  const overrideRequested = input.override != null;
  const overrideAllowed = input.policy.allowOverride !== false;
  const noteRequired = input.policy.requireOverrideNote !== false;
  const overrideApplied = overrideRequested && overrideAllowed && (!noteRequired || note.length > 0);

  if (mode === AVAILABILITY_ENFORCEMENT.WARN) {
    return {
      allowed: true,
      status: overrideApplied ? AVAILABILITY_CHECK_STATUSES.OVERRIDDEN : AVAILABILITY_CHECK_STATUSES.CONFLICT,
      conflicts,
      overrideApplied,
      mode,
    };
  }

  return {
    allowed: overrideApplied,
    status: overrideApplied ? AVAILABILITY_CHECK_STATUSES.OVERRIDDEN : AVAILABILITY_CHECK_STATUSES.CONFLICT,
    conflicts,
    overrideApplied,
    mode,
  };
}
