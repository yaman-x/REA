/**
 * Pure attendance engine.
 *
 * All times are absolute UTC instants. The engine never reads the clock, the
 * database or the browser: callers pass `now` and plain values, so overnight
 * shifts, DST transitions and every status rule can be unit-tested exactly.
 *
 * Net working time = elapsed time - unpaid break time.
 * Paid breaks stay in net working time because the organization treats them as
 * paid. Incomplete breaks are reported, never guessed.
 */

import {
  ATTENDANCE_POLICY_DEFAULTS,
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
} from "@/lib/domain";

export type AttendancePolicyValues = {
  earlyClockInMinutes: number;
  graceMinutes: number;
  earlyDepartureGraceMinutes: number;
  missedClockInMinutes: number;
  missingClockOutMinutes: number;
  absenceAfterMinutes: number;
  verificationMode: string;
};

export function normalizePolicy(policy?: Partial<AttendancePolicyValues> | null): AttendancePolicyValues {
  return {
    earlyClockInMinutes: policy?.earlyClockInMinutes ?? ATTENDANCE_POLICY_DEFAULTS.earlyClockInMinutes,
    graceMinutes: policy?.graceMinutes ?? ATTENDANCE_POLICY_DEFAULTS.graceMinutes,
    earlyDepartureGraceMinutes:
      policy?.earlyDepartureGraceMinutes ?? ATTENDANCE_POLICY_DEFAULTS.earlyDepartureGraceMinutes,
    missedClockInMinutes: policy?.missedClockInMinutes ?? ATTENDANCE_POLICY_DEFAULTS.missedClockInMinutes,
    missingClockOutMinutes:
      policy?.missingClockOutMinutes ?? ATTENDANCE_POLICY_DEFAULTS.missingClockOutMinutes,
    absenceAfterMinutes: policy?.absenceAfterMinutes ?? ATTENDANCE_POLICY_DEFAULTS.absenceAfterMinutes,
    verificationMode: policy?.verificationMode ?? ATTENDANCE_POLICY_DEFAULTS.verificationMode,
  };
}

export type BreakInput = {
  startedAt: Date;
  endedAt: Date | null;
  paid: boolean;
};

export type AttendanceMetrics = {
  /** Wall-clock time between clock-in and clock-out (or now). */
  elapsedMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  /** elapsed - unpaid breaks. Paid breaks are not deducted. */
  workedMinutes: number;
  scheduledMinutes: number | null;
  /** worked - scheduled. Null until the session is closed. */
  differenceMinutes: number | null;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  completedBreaks: number;
  incompleteBreaks: number;
  activeBreak: BreakInput | null;
};

const MINUTE = 60_000;

export function minutesBetween(start: Date, end: Date): number {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / MINUTE));
}

export function lateMinutes(
  clockInAt: Date,
  scheduledStartAt: Date | null,
  graceMinutes: number,
): number {
  if (!scheduledStartAt) return 0;
  const threshold = scheduledStartAt.getTime() + Math.max(0, graceMinutes) * MINUTE;
  return Math.max(0, Math.round((clockInAt.getTime() - threshold) / MINUTE));
}

export function earlyDepartureMinutes(
  clockOutAt: Date,
  scheduledEndAt: Date | null,
  graceMinutes: number,
): number {
  if (!scheduledEndAt) return 0;
  const threshold = scheduledEndAt.getTime() - Math.max(0, graceMinutes) * MINUTE;
  return Math.max(0, Math.round((threshold - clockOutAt.getTime()) / MINUTE));
}

export function computeAttendanceMetrics(input: {
  clockInAt: Date;
  clockOutAt: Date | null;
  scheduledStartAt?: Date | null;
  scheduledEndAt?: Date | null;
  breaks: BreakInput[];
  policy?: Partial<AttendancePolicyValues> | null;
  now: Date;
}): AttendanceMetrics {
  const policy = normalizePolicy(input.policy);
  const end = input.clockOutAt ?? input.now;
  const elapsedMinutes = minutesBetween(input.clockInAt, end);

  let paidBreakMinutes = 0;
  let unpaidBreakMinutes = 0;
  let completedBreaks = 0;
  let incompleteBreaks = 0;
  let activeBreak: BreakInput | null = null;

  for (const item of input.breaks) {
    if (!item.endedAt) {
      incompleteBreaks += 1;
      activeBreak = item;
      continue;
    }
    const minutes = minutesBetween(item.startedAt, item.endedAt);
    completedBreaks += 1;
    if (item.paid) paidBreakMinutes += minutes;
    else unpaidBreakMinutes += minutes;
  }

  const workedMinutes = Math.max(0, elapsedMinutes - unpaidBreakMinutes);
  const scheduledMinutes =
    input.scheduledStartAt && input.scheduledEndAt
      ? minutesBetween(input.scheduledStartAt, input.scheduledEndAt)
      : null;

  return {
    elapsedMinutes,
    paidBreakMinutes,
    unpaidBreakMinutes,
    workedMinutes,
    scheduledMinutes,
    differenceMinutes:
      input.clockOutAt && scheduledMinutes != null ? workedMinutes - scheduledMinutes : null,
    lateMinutes: lateMinutes(input.clockInAt, input.scheduledStartAt ?? null, policy.graceMinutes),
    earlyDepartureMinutes: input.clockOutAt
      ? earlyDepartureMinutes(input.clockOutAt, input.scheduledEndAt ?? null, policy.earlyDepartureGraceMinutes)
      : 0,
    completedBreaks,
    incompleteBreaks,
    activeBreak,
  };
}

export type AttendanceStatusInput = {
  now: Date;
  shiftStatus: string;
  approvedTimeOff: boolean;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  hasActiveBreak: boolean;
  hasPendingCorrection: boolean;
  hasApprovedCorrection: boolean;
  policy?: Partial<AttendancePolicyValues> | null;
};

/** Late drives the state only after the grace period set by the policy. */
export function attendanceStatus(input: AttendanceStatusInput): AttendanceStatus {
  const policy = normalizePolicy(input.policy);

  if (input.shiftStatus === "CANCELLED") return ATTENDANCE_STATUSES.CANCELLED;
  if (!input.clockInAt && input.approvedTimeOff) return ATTENDANCE_STATUSES.TIME_OFF;

  const start = input.scheduledStartAt;
  const end = input.scheduledEndAt;
  const nowMs = input.now.getTime();

  if (!input.clockInAt) {
    if (!start) return ATTENDANCE_STATUSES.SCHEDULED;
    if (nowMs < start.getTime()) return ATTENDANCE_STATUSES.SCHEDULED;
    if (nowMs < start.getTime() + policy.missedClockInMinutes * MINUTE) {
      return ATTENDANCE_STATUSES.NOT_CLOCKED_IN;
    }
    if (nowMs < start.getTime() + policy.absenceAfterMinutes * MINUTE) {
      return ATTENDANCE_STATUSES.MISSED_CLOCK_IN;
    }
    return ATTENDANCE_STATUSES.ABSENT;
  }

  if (!input.clockOutAt) {
    if (input.hasActiveBreak) return ATTENDANCE_STATUSES.ON_BREAK;
    if (end && nowMs > end.getTime() + policy.missingClockOutMinutes * MINUTE) {
      return ATTENDANCE_STATUSES.MISSING_CLOCK_OUT;
    }
    if (start && nowMs < start.getTime()) return ATTENDANCE_STATUSES.ON_TIME;
    if (lateMinutes(input.clockInAt, start, policy.graceMinutes) > 0) return ATTENDANCE_STATUSES.LATE;
    return ATTENDANCE_STATUSES.WORKING;
  }

  if (input.hasPendingCorrection) return ATTENDANCE_STATUSES.PENDING_CORRECTION;
  if (input.hasApprovedCorrection) return ATTENDANCE_STATUSES.CORRECTED;
  if (earlyDepartureMinutes(input.clockOutAt, end, policy.earlyDepartureGraceMinutes) > 0) {
    return ATTENDANCE_STATUSES.EARLY_DEPARTURE;
  }
  if (lateMinutes(input.clockInAt, start, policy.graceMinutes) > 0) return ATTENDANCE_STATUSES.LATE;
  return ATTENDANCE_STATUSES.CLOCKED_OUT;
}

export type AttendanceExceptionCode =
  | "LATE_ARRIVAL"
  | "EARLY_DEPARTURE"
  | "MISSED_CLOCK_IN"
  | "MISSING_CLOCK_OUT"
  | "ABSENT"
  | "INCOMPLETE_BREAK"
  | "NOT_CLOCKED_IN";

export type AttendanceException = { code: AttendanceExceptionCode; message: string };

/**
 * Manager-facing exception list for one scheduled shift / session. Absence is
 * only reported after the organization's absence window, never at shift start.
 */
export function attendanceExceptions(input: {
  status: AttendanceStatus;
  metrics?: AttendanceMetrics | null;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  policy?: Partial<AttendancePolicyValues> | null;
}): AttendanceException[] {
  const out: AttendanceException[] = [];
  const policy = normalizePolicy(input.policy);

  switch (input.status) {
    case ATTENDANCE_STATUSES.LATE:
      out.push({
        code: "LATE_ARRIVAL",
        message: "Clocked in after the scheduled start plus the grace period.",
      });
      break;
    case ATTENDANCE_STATUSES.EARLY_DEPARTURE:
      out.push({
        code: "EARLY_DEPARTURE",
        message: "Clocked out before the scheduled end minus the grace period.",
      });
      break;
    case ATTENDANCE_STATUSES.MISSED_CLOCK_IN:
      out.push({
        code: "MISSED_CLOCK_IN",
        message: `No clock-in ${policy.missedClockInMinutes} minutes after the shift started.`,
      });
      break;
    case ATTENDANCE_STATUSES.MISSING_CLOCK_OUT:
      out.push({
        code: "MISSING_CLOCK_OUT",
        message: `No clock-out ${policy.missingClockOutMinutes} minutes after the scheduled end.`,
      });
      break;
    case ATTENDANCE_STATUSES.ABSENT:
      out.push({
        code: "ABSENT",
        message: `No clock-in within ${policy.absenceAfterMinutes} minutes of the shift start.`,
      });
      break;
    case ATTENDANCE_STATUSES.NOT_CLOCKED_IN:
      out.push({
        code: "NOT_CLOCKED_IN",
        message: "The shift has started and there is no clock-in yet.",
      });
      break;
    default:
      break;
  }

  if (input.metrics && input.metrics.incompleteBreaks > 0) {
    out.push({
      code: "INCOMPLETE_BREAK",
      message: "A break is still open and is excluded from recorded break time.",
    });
  }

  return out;
}

/** Choose the most relevant exception for a card headline. */
export function primaryException(exceptions: AttendanceException[]): AttendanceException | null {
  const priority: AttendanceExceptionCode[] = [
    "ABSENT",
    "MISSING_CLOCK_OUT",
    "MISSED_CLOCK_IN",
    "EARLY_DEPARTURE",
    "LATE_ARRIVAL",
    "INCOMPLETE_BREAK",
    "NOT_CLOCKED_IN",
  ];
  for (const code of priority) {
    const found = exceptions.find((row) => row.code === code);
    if (found) return found;
  }
  return exceptions[0] ?? null;
}

/**
 * A punch correction is only applied when the proposed instant is coherent with
 * the session it belongs to. The server calls this before saving or approving.
 */
export function validateCorrectionTiming(input: {
  field: string;
  proposedValue: Date;
  now: Date;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  breakStartAt?: Date | null;
  breakEndAt?: Date | null;
}): string | null {
  const { proposedValue } = input;
  if (proposedValue.getTime() > input.now.getTime() + MINUTE) {
    return "The corrected time cannot be in the future.";
  }

  if (input.field === "CLOCK_IN") {
    if (input.clockOutAt && proposedValue.getTime() >= input.clockOutAt.getTime()) {
      return "The clock-in must be earlier than the clock-out.";
    }
  }

  if (input.field === "CLOCK_OUT") {
    if (input.clockInAt && proposedValue.getTime() <= input.clockInAt.getTime()) {
      return "The clock-out must be later than the clock-in.";
    }
  }

  if (input.field === "BREAK_START") {
    if (input.breakEndAt && proposedValue.getTime() >= input.breakEndAt.getTime()) {
      return "The break start must be earlier than the break end.";
    }
    if (input.clockInAt && proposedValue.getTime() < input.clockInAt.getTime()) {
      return "The break must start after the clock-in.";
    }
    if (input.clockOutAt && proposedValue.getTime() > input.clockOutAt.getTime()) {
      return "The break must start before the clock-out.";
    }
  }

  if (input.field === "BREAK_END") {
    if (!input.breakStartAt) return "Choose the break this correction belongs to.";
    if (proposedValue.getTime() <= input.breakStartAt.getTime()) {
      return "The break end must be later than the break start.";
    }
    if (input.clockOutAt && proposedValue.getTime() > input.clockOutAt.getTime()) {
      return "The break must end before the clock-out.";
    }
  }

  return null;
}

export function attendanceTimeLabel(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
