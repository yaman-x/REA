/**
 * Timesheet calculation engine — pure functions only.
 *
 * Inputs are absolute UTC instants from the attendance tables. Nothing here
 * reads the database, the server clock or the browser timezone, so every rule
 * can be unit-tested at a boundary (midnight, DST, grace threshold).
 *
 * Conventions (documented in docs/TIMESHEET_ENGINE.md):
 * - Business date: the local date the shift started, unless the policy selects
 *   END_DATE. The flag is per policy, not a hardcoded assumption.
 * - Punches are rounded individually to the nearest step. If a punch is within
 *   `graceMinutes` of its scheduled time it snaps to the scheduled time instead.
 * - Unpaid breaks are subtracted. A break is clamped to the session window, so
 *   a break that runs past clock-out cannot subtract more than the shift.
 * - Daily overtime and weekly overtime are both computed. The larger total wins;
 *   the remainder is allocated to the most recent days first.
 */

import { businessDate, parseISODate, startOfWeekISO, zonedTimeToUtc } from "./time";

export const TIMESHEET_STATUSES = {
  DRAFT: "DRAFT",
  PENDING_REVIEW: "PENDING_REVIEW",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
} as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[keyof typeof TIMESHEET_STATUSES];

export const TIMESHEET_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  PENDING_REVIEW: "Pending review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export const TIMESHEET_ACTIONS = {
  CALCULATED: "CALCULATED",
  CORRECTED: "CORRECTED",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  REOPENED: "REOPENED",
  FLAGGED: "FLAGGED",
} as const;
export type TimesheetAction = (typeof TIMESHEET_ACTIONS)[keyof typeof TIMESHEET_ACTIONS];

export const TIMESHEET_ACTION_LABELS: Record<string, string> = {
  CALCULATED: "Calculated",
  CORRECTED: "Corrected",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REOPENED: "Reopened",
  FLAGGED: "Flagged by employee",
};

export const ROUNDING_RULES = {
  NONE: "NONE",
  NEAREST_5: "NEAREST_5",
  NEAREST_15: "NEAREST_15",
  NEAREST_30: "NEAREST_30",
} as const;
export type RoundingRule = (typeof ROUNDING_RULES)[keyof typeof ROUNDING_RULES];

export const ROUNDING_RULE_LABELS: Record<string, string> = {
  NONE: "No rounding (exact minutes)",
  NEAREST_5: "Nearest 5 minutes",
  NEAREST_15: "Nearest 15 minutes",
  NEAREST_30: "Nearest 30 minutes",
};

export const BREAK_DEDUCTION_RULES = {
  UNPAID_ONLY: "UNPAID_ONLY",
  SCHEDULED: "SCHEDULED",
  NONE: "NONE",
} as const;
export type BreakDeductionRule = (typeof BREAK_DEDUCTION_RULES)[keyof typeof BREAK_DEDUCTION_RULES];

export const BREAK_DEDUCTION_RULE_LABELS: Record<string, string> = {
  UNPAID_ONLY: "Deduct recorded unpaid breaks",
  SCHEDULED: "Deduct the scheduled break length",
  NONE: "Deduct nothing",
};

export const OVERNIGHT_RULES = {
  START_DATE: "START_DATE",
  END_DATE: "END_DATE",
} as const;
export type OvernightRule = (typeof OVERNIGHT_RULES)[keyof typeof OVERNIGHT_RULES];

export const OVERNIGHT_RULE_LABELS: Record<string, string> = {
  START_DATE: "Business date = the day the shift started",
  END_DATE: "Business date = the day the shift ended",
};

/** Bump when the calculation rules change in a way that alters results. */
export const CALCULATION_VERSION = 1;

/** The columns of the approved-timesheet CSV, in order. Do not reorder casually. */
export const TIMESHEET_CSV_COLUMNS = [
  "employee_code",
  "employee_name",
  "pay_period_start",
  "pay_period_end",
  "business_date",
  "regular_hours",
  "overtime_hours",
  "break_minutes_deducted",
  "total_hours",
  "status",
  "policy_name",
  "calculation_version",
  "calculated_at",
  "approved_at",
  "approved_by",
] as const;

export type TimesheetPolicyRules = {
  id: string | null;
  name: string;
  dailyThresholdMinutes: number | null;
  weeklyThresholdMinutes: number | null;
  multiplier: number;
  roundingRule: RoundingRule;
  graceMinutes: number;
  breakDeductionRule: BreakDeductionRule;
  overnightBusinessDateRule: OvernightRule;
  gapThresholdMinutes: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

export type TimesheetBreakInput = {
  startedAt: Date;
  endedAt: Date | null;
  paid: boolean;
};

export type TimesheetPunch = {
  id: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  scheduledBreakMinutes: number;
  breaks: TimesheetBreakInput[];
};

export type TimesheetDay = {
  businessDate: string;
  sourceAttendanceIds: string[];
  workedMinutes: number;
  breakMinutesDeducted: number;
  regularMinutes: number;
  overtimeMinutes: number;
  missingPunchFlag: boolean;
  missingPunchNote: string | null;
  longGapFlag: boolean;
  policyId: string | null;
  policyName: string;
  policySnapshot: string;
  issues: string[];
};

const STEP_MINUTES: Record<RoundingRule, number> = {
  NONE: 0,
  NEAREST_5: 5,
  NEAREST_15: 15,
  NEAREST_30: 30,
};

/** Round an instant to the nearest step (half rounds up). NONE is a no-op. */
export function roundInstant(at: Date, rule: RoundingRule): Date {
  const step = STEP_MINUTES[rule];
  if (!step) return at;
  const stepMs = step * 60_000;
  return new Date(Math.round(at.getTime() / stepMs) * stepMs);
}

/**
 * Round one punch. A punch within `graceMinutes` of its scheduled time snaps to
 * the scheduled time; that is what makes a 7-minute grace meaningful. At
 * exactly the grace boundary the scheduled time wins (inclusive).
 */
export function roundPunch(
  at: Date,
  scheduled: Date | null,
  rule: RoundingRule,
  graceMinutes: number,
): Date {
  if (scheduled && graceMinutes > 0) {
    const difference = Math.abs(at.getTime() - scheduled.getTime());
    if (difference <= graceMinutes * 60_000) return new Date(scheduled.getTime());
  }
  return roundInstant(at, rule);
}

/** Unpaid break minutes that fall inside the session window. */
export function unpaidBreakMinutes(punch: TimesheetPunch, rule: BreakDeductionRule): number {
  if (rule === "NONE") return 0;
  const windowEnd = punch.clockOutAt;
  if (!windowEnd) return 0;

  if (rule === "SCHEDULED") {
    const worked = Math.max(0, Math.round((windowEnd.getTime() - punch.clockInAt.getTime()) / 60_000));
    return Math.min(Math.max(0, punch.scheduledBreakMinutes), worked);
  }

  let total = 0;
  for (const entry of punch.breaks) {
    if (entry.paid) continue;
    const end = entry.endedAt ?? windowEnd;
    const startMs = Math.max(entry.startedAt.getTime(), punch.clockInAt.getTime());
    // A break that spans a punch gap is clamped, never double-counted.
    const endMs = Math.min(end.getTime(), windowEnd.getTime());
    if (endMs > startMs) total += Math.round((endMs - startMs) / 60_000);
  }
  return total;
}

/**
 * Business date for a punch. `END_DATE` only changes the answer when the local
 * start and end dates differ, so a same-day shift is unaffected.
 */
export function businessDateForPunch(
  punch: TimesheetPunch,
  timezone: string,
  rule: OvernightRule,
): string {
  const startDate = businessDate(punch.clockInAt, timezone);
  if (rule !== "END_DATE" || !punch.clockOutAt) return startDate;
  const endDate = businessDate(punch.clockOutAt, timezone);
  return endDate !== startDate ? endDate : startDate;
}

/** The policy in effect at the start of a business date, in the given zone. */
export function resolvePolicyForDate(
  policies: TimesheetPolicyRules[],
  dateISO: string,
  timezone: string,
): TimesheetPolicyRules | null {
  const dayStart = zonedTimeToUtc(dateISO, 0, 0, timezone).getTime();
  let best: TimesheetPolicyRules | null = null;
  for (const policy of policies) {
    const from = policy.effectiveFrom.getTime();
    const to = policy.effectiveTo ? policy.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
    if (from <= dayStart && dayStart < to) {
      if (!best || policy.effectiveFrom.getTime() > best.effectiveFrom.getTime()) best = policy;
    }
  }
  return best;
}

export function policySnapshot(policy: TimesheetPolicyRules): string {
  return JSON.stringify({
    version: CALCULATION_VERSION,
    name: policy.name,
    dailyThresholdMinutes: policy.dailyThresholdMinutes,
    weeklyThresholdMinutes: policy.weeklyThresholdMinutes,
    multiplier: policy.multiplier,
    roundingRule: policy.roundingRule,
    graceMinutes: policy.graceMinutes,
    breakDeductionRule: policy.breakDeductionRule,
    overnightBusinessDateRule: policy.overnightBusinessDateRule,
    gapThresholdMinutes: policy.gapThresholdMinutes,
    effectiveFrom: policy.effectiveFrom.toISOString(),
    effectiveTo: policy.effectiveTo ? policy.effectiveTo.toISOString() : null,
  });
}

/**
 * Calculate one day from its punches, before overtime is applied.
 * Open sessions (clock-in without clock-out) produce 0 minutes and a flag.
 */
export function calculateDay(
  dateISO: string,
  punches: TimesheetPunch[],
  policy: TimesheetPolicyRules,
  timezone: string,
): TimesheetDay {
  const issues: string[] = [];
  let workedMinutes = 0;
  let breakMinutesDeducted = 0;
  let missingPunchNote: string | null = null;

  const sorted = [...punches].sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());

  for (const punch of sorted) {
    if (!punch.clockOutAt) {
      issues.push("MISSING_CLOCK_OUT");
      missingPunchNote = missingPunchNote ?? "Clock-in with no clock-out. Hours are not counted.";
      continue;
    }
    if (!punch.scheduledStartAt && !punch.scheduledEndAt) {
      issues.push("ORPHANED_PUNCH");
    }
    const roundedIn = roundPunch(punch.clockInAt, punch.scheduledStartAt, policy.roundingRule, policy.graceMinutes);
    const roundedOut = roundPunch(punch.clockOutAt, punch.scheduledEndAt, policy.roundingRule, policy.graceMinutes);
    const elapsed = Math.max(0, Math.round((roundedOut.getTime() - roundedIn.getTime()) / 60_000));
    const deducted = Math.min(unpaidBreakMinutes(punch, policy.breakDeductionRule), elapsed);
    workedMinutes += elapsed - deducted;
    breakMinutesDeducted += deducted;
  }

  let longGapFlag = false;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    if (!previous.clockOutAt) continue;
    const gap = Math.round((sorted[index].clockInAt.getTime() - previous.clockOutAt.getTime()) / 60_000);
    if (gap > policy.gapThresholdMinutes) {
      longGapFlag = true;
      issues.push("LONG_GAP");
      break;
    }
  }

  return {
    businessDate: dateISO,
    sourceAttendanceIds: sorted.map((punch) => punch.id),
    workedMinutes,
    breakMinutesDeducted,
    regularMinutes: workedMinutes,
    overtimeMinutes: 0,
    missingPunchFlag: issues.includes("MISSING_CLOCK_OUT"),
    missingPunchNote,
    longGapFlag,
    policyId: policy.id,
    policyName: policy.name,
    policySnapshot: policySnapshot(policy),
    issues,
  };
}

/**
 * Apply daily and weekly overtime.
 *
 * Both thresholds produce a candidate total. The larger wins (the common
 * "whichever gives more overtime" convention). Daily overtime is assigned to the
 * day that produced it; any extra weekly overtime is allocated to the latest
 * days first, capped by the hours actually worked that day.
 *
 * Weekly thresholds come from the policy in effect on the last day of the week.
 */
export function applyOvertime(
  days: TimesheetDay[],
  policies: TimesheetPolicyRules[],
  timezone: string,
): TimesheetDay[] {
  const byWeek = new Map<string, TimesheetDay[]>();
  for (const day of days) {
    const week = startOfWeekISO(day.businessDate);
    const list = byWeek.get(week) ?? [];
    list.push(day);
    byWeek.set(week, list);
  }

  for (const [weekStart, weekDays] of byWeek) {
    const ordered = [...weekDays].sort((a, b) => (a.businessDate < b.businessDate ? -1 : 1));
    const lastDate = ordered[ordered.length - 1].businessDate;
    const weeklyPolicy = resolvePolicyForDate(policies, lastDate, timezone);
    const weekTotal = ordered.reduce((sum, day) => sum + day.workedMinutes, 0);

    let dailyOvertime = 0;
    for (const day of ordered) {
      const dailyPolicy = resolvePolicyForDate(policies, day.businessDate, timezone);
      const threshold = dailyPolicy?.dailyThresholdMinutes ?? null;
      day.overtimeMinutes = threshold == null ? 0 : Math.max(0, day.workedMinutes - threshold);
      day.regularMinutes = day.workedMinutes - day.overtimeMinutes;
      dailyOvertime += day.overtimeMinutes;
    }

    const weeklyThreshold = weeklyPolicy?.weeklyThresholdMinutes ?? null;
    const weeklyOvertime = weeklyThreshold == null ? 0 : Math.max(0, weekTotal - weeklyThreshold);
    const target = Math.max(dailyOvertime, weeklyOvertime);

    let remainder = target - dailyOvertime;
    if (remainder > 0) {
      // Latest days first keep older days whole.
      for (let index = ordered.length - 1; index >= 0 && remainder > 0; index -= 1) {
        const day = ordered[index];
        const spare = day.regularMinutes;
        if (spare <= 0) continue;
        const take = Math.min(spare, remainder);
        day.overtimeMinutes += take;
        day.regularMinutes -= take;
        remainder -= take;
      }
    }

    // Keep weekStart referenced for traceability in tests/debugging.
    void weekStart;
  }

  return days;
}

export type CalculateTimesheetInput = {
  punches: TimesheetPunch[];
  timezone: string;
  policies: TimesheetPolicyRules[];
};

/**
 * Full calculation. Deterministic and pure: the same punches and policies always
 * produce the same days, which is what makes recalculation idempotent.
 */
export function calculateTimesheet({ punches, timezone, policies }: CalculateTimesheetInput): TimesheetDay[] {
  if (policies.length === 0) return [];
  const groups = new Map<string, { punches: TimesheetPunch[]; policy: TimesheetPolicyRules }>();

  for (const punch of punches) {
    const startPolicy = resolvePolicyForDate(policies, businessDate(punch.clockInAt, timezone), timezone);
    if (!startPolicy) continue;
    const date = businessDateForPunch(punch, timezone, startPolicy.overnightBusinessDateRule);
    const existing = groups.get(date);
    if (existing) {
      existing.punches.push(punch);
    } else {
      groups.set(date, { punches: [punch], policy: startPolicy });
    }
  }

  const days: TimesheetDay[] = [];
  for (const [date, group] of groups) {
    const policy = resolvePolicyForDate(policies, date, timezone) ?? group.policy;
    days.push(calculateDay(date, group.punches, policy, timezone));
  }

  days.sort((a, b) => (a.businessDate < b.businessDate ? -1 : 1));
  return applyOvertime(days, policies, timezone);
}

/** Total minutes in a set of days. */
export function totalsOf(days: TimesheetDay[]) {
  return days.reduce(
    (acc, day) => ({
      workedMinutes: acc.workedMinutes + day.workedMinutes,
      regularMinutes: acc.regularMinutes + day.regularMinutes,
      overtimeMinutes: acc.overtimeMinutes + day.overtimeMinutes,
      breakMinutesDeducted: acc.breakMinutesDeducted + day.breakMinutesDeducted,
    }),
    { workedMinutes: 0, regularMinutes: 0, overtimeMinutes: 0, breakMinutesDeducted: 0 },
  );
}

/**
 * Weekly grouping used by the UI and tests. Monday-based in the employee zone,
 * consistent with the scheduler.
 */
export function weekKeyFor(dateISO: string): string {
  return startOfWeekISO(dateISO);
}

/** Days covered by an inclusive pay period. */
export function payPeriodDates(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 400) {
    out.push(cursor);
    const next = parseISODate(cursor);
    next.setUTCDate(next.getUTCDate() + 1);
    cursor = next.toISOString().slice(0, 10);
    guard += 1;
  }
  return out;
}
