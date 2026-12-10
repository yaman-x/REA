import { describe, expect, it } from "vitest";

import {
  applyOvertime,
  businessDateForPunch,
  calculateDay,
  calculateTimesheet,
  CALCULATION_VERSION,
  resolvePolicyForDate,
  roundInstant,
  roundPunch,
  totalsOf,
  type TimesheetPolicyRules,
  type TimesheetPunch,
} from "@/lib/timesheet";
import { zonedTimeToUtc } from "@/lib/time";

const NY = "America/New_York";

function policy(overrides: Partial<TimesheetPolicyRules> = {}): TimesheetPolicyRules {
  return {
    id: "policy-a",
    name: "Standard",
    dailyThresholdMinutes: null,
    weeklyThresholdMinutes: null,
    multiplier: 1.5,
    roundingRule: "NONE",
    graceMinutes: 0,
    breakDeductionRule: "UNPAID_ONLY",
    overnightBusinessDateRule: "START_DATE",
    gapThresholdMinutes: 240,
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    ...overrides,
  };
}

function punch(overrides: Partial<TimesheetPunch>): TimesheetPunch {
  return {
    id: "att-1",
    clockInAt: new Date("2026-01-05T21:00:00.000Z"),
    clockOutAt: new Date("2026-01-06T05:00:00.000Z"),
    scheduledStartAt: null,
    scheduledEndAt: null,
    scheduledBreakMinutes: 0,
    breaks: [],
    ...overrides,
  };
}

describe("rounding", () => {
  it("snaps a punch to the scheduled time at exactly the grace boundary", () => {
    const scheduled = new Date("2026-01-05T21:00:00.000Z");
    const actual = new Date("2026-01-05T21:07:00.000Z");
    expect(roundPunch(actual, scheduled, "NEAREST_15", 7).toISOString()).toBe(scheduled.toISOString());
  });

  it("rounds one minute past the grace boundary to the nearest step", () => {
    const scheduled = new Date("2026-01-05T21:00:00.000Z");
    const actual = new Date("2026-01-05T21:08:00.000Z");
    expect(roundPunch(actual, scheduled, "NEAREST_15", 7).toISOString()).toBe(
      "2026-01-05T21:15:00.000Z",
    );
  });

  it("rounds the clock-out with the same rule as the clock-in", () => {
    const scheduled = new Date("2026-01-06T05:00:00.000Z");
    const actual = new Date("2026-01-06T05:06:00.000Z");
    expect(roundPunch(actual, scheduled, "NEAREST_15", 7).toISOString()).toBe(scheduled.toISOString());
    const late = new Date("2026-01-06T05:08:00.000Z");
    expect(roundPunch(late, scheduled, "NEAREST_15", 7).toISOString()).toBe("2026-01-06T05:15:00.000Z");
  });

  it("rounds half a step up and a quarter step down", () => {
    expect(roundInstant(new Date("2026-01-05T21:07:30.000Z"), "NEAREST_15").toISOString()).toBe(
      "2026-01-05T21:15:00.000Z",
    );
    expect(roundInstant(new Date("2026-01-05T21:07:00.000Z"), "NEAREST_15").toISOString()).toBe(
      "2026-01-05T21:00:00.000Z",
    );
  });
});

describe("business date", () => {
  it("attributes an overnight shift to its start date by default", () => {
    const session = punch({});
    expect(businessDateForPunch(session, NY, "START_DATE")).toBe("2026-01-05");
  });

  it("attributes an overnight shift to its end date when the policy says so", () => {
    const session = punch({});
    expect(businessDateForPunch(session, NY, "END_DATE")).toBe("2026-01-06");
  });

  it("does not move a same-day shift when END_DATE is selected", () => {
    const session = punch({
      clockInAt: new Date("2026-01-05T14:00:00.000Z"),
      clockOutAt: new Date("2026-01-05T22:00:00.000Z"),
    });
    expect(businessDateForPunch(session, NY, "END_DATE")).toBe("2026-01-05");
  });
});

describe("DST weeks", () => {
  it("counts real elapsed time across spring-forward (23-hour day)", () => {
    // 00:00 EST -> 06:00 EDT on 2026-03-08: wall clock says 6h, real elapsed is 5h.
    const start = zonedTimeToUtc("2026-03-08", 0, 0, NY);
    const end = zonedTimeToUtc("2026-03-08", 6, 0, NY);
    const days = calculateTimesheet({
      timezone: NY,
      policies: [policy()],
      punches: [punch({ clockInAt: start, clockOutAt: end })],
    });
    expect(days[0].businessDate).toBe("2026-03-08");
    expect(days[0].workedMinutes).toBe(300);
  });

  it("counts real elapsed time across fall-back (25-hour day)", () => {
    // 00:00 EDT -> 06:00 EST on 2026-11-01: real elapsed is 7h.
    const start = zonedTimeToUtc("2026-11-01", 0, 0, NY);
    const end = zonedTimeToUtc("2026-11-01", 6, 0, NY);
    const days = calculateTimesheet({
      timezone: NY,
      policies: [policy()],
      punches: [punch({ clockInAt: start, clockOutAt: end })],
    });
    expect(days[0].businessDate).toBe("2026-11-01");
    expect(days[0].workedMinutes).toBe(420);
  });

  it("keeps an overnight shift on its start date across the spring transition", () => {
    // 22:00 Mar 7 EST -> 06:00 Mar 8 EDT = 7h real.
    const start = zonedTimeToUtc("2026-03-07", 22, 0, NY);
    const end = zonedTimeToUtc("2026-03-08", 6, 0, NY);
    const days = calculateTimesheet({
      timezone: NY,
      policies: [policy()],
      punches: [punch({ clockInAt: start, clockOutAt: end })],
    });
    expect(days).toHaveLength(1);
    expect(days[0].businessDate).toBe("2026-03-07");
    expect(days[0].workedMinutes).toBe(420);
  });
});

describe("overtime", () => {
  it("uses whichever is larger: daily or weekly overtime", () => {
    const p = policy({ dailyThresholdMinutes: 8 * 60, weeklyThresholdMinutes: 40 * 60 });
    // Mon-Fri, 8h each: weekly 40h, daily 0 -> no overtime.
    const days = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"].map((date) => ({
      businessDate: date,
      sourceAttendanceIds: [date],
      workedMinutes: 480,
      breakMinutesDeducted: 0,
      regularMinutes: 480,
      overtimeMinutes: 0,
      missingPunchFlag: false,
      missingPunchNote: null,
      longGapFlag: false,
      policyId: "policy-a",
      policyName: "Standard",
      policySnapshot: "{}",
      issues: [],
    }));
    expect(totalsOf(applyOvertime(days, [p], NY)).overtimeMinutes).toBe(0);

    // Mon-Fri, 9h each: daily OT 5h, weekly OT 5h -> 5h.
    const nine = days.map((day) => ({ ...day, workedMinutes: 540, regularMinutes: 540 }));
    const dailyFirst = applyOvertime(nine, [p], NY);
    expect(totalsOf(dailyFirst).overtimeMinutes).toBe(300);
    expect(dailyFirst.every((day) => day.overtimeMinutes === 60)).toBe(true);
  });

  it("allocates weekly-only overtime to the latest days first", () => {
    const p = policy({ dailyThresholdMinutes: 8 * 60, weeklyThresholdMinutes: 35 * 60 });
    const dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"];
    const days = dates.map((date) => ({
      businessDate: date,
      sourceAttendanceIds: [date],
      workedMinutes: 480,
      breakMinutesDeducted: 0,
      regularMinutes: 480,
      overtimeMinutes: 0,
      missingPunchFlag: false,
      missingPunchNote: null,
      longGapFlag: false,
      policyId: "policy-a",
      policyName: "Standard",
      policySnapshot: "{}",
      issues: [],
    }));
    const result = applyOvertime(days, [p], NY);
    expect(totalsOf(result).overtimeMinutes).toBe(300);
    // The rule fills the latest day first, then moves backwards.
    expect(result[4].overtimeMinutes).toBe(300);
    expect(result[3].overtimeMinutes).toBe(0);
    expect(result[0].overtimeMinutes).toBe(0);
  });

  it("keeps each day on the policy in effect on that date", () => {
    const oldPolicy = policy({ id: "old", dailyThresholdMinutes: 8 * 60, effectiveFrom: new Date("2026-01-01T05:00:00.000Z") });
    const newPolicy = policy({
      id: "new",
      dailyThresholdMinutes: 10 * 60,
      effectiveFrom: new Date("2026-01-08T05:00:00.000Z"),
    });

    const days = [
      calculateDay("2026-01-05", [punch({ id: "a", clockInAt: new Date("2026-01-05T14:00:00.000Z"), clockOutAt: new Date("2026-01-05T23:00:00.000Z") })], oldPolicy, NY),
      calculateDay("2026-01-09", [punch({ id: "b", clockInAt: new Date("2026-01-09T14:00:00.000Z"), clockOutAt: new Date("2026-01-09T23:00:00.000Z") })], newPolicy, NY),
    ];
    const result = applyOvertime(days, [oldPolicy, newPolicy], NY);

    expect(result[0].policyId).toBe("old");
    expect(result[0].overtimeMinutes).toBe(60); // 9h - 8h
    expect(result[1].policyId).toBe("new");
    expect(result[1].overtimeMinutes).toBe(0); // 9h < 10h

    expect(resolvePolicyForDate([oldPolicy, newPolicy], "2026-01-07", NY)?.id).toBe("old");
    expect(resolvePolicyForDate([oldPolicy, newPolicy], "2026-01-08", NY)?.id).toBe("new");
  });
});

describe("breaks", () => {
  it("subtracts multiple unpaid breaks and ignores paid ones", () => {
    const day = calculateDay(
      "2026-01-05",
      [
        punch({
          clockInAt: new Date("2026-01-05T14:00:00.000Z"),
          clockOutAt: new Date("2026-01-05T22:00:00.000Z"),
          breaks: [
            { startedAt: new Date("2026-01-05T16:00:00.000Z"), endedAt: new Date("2026-01-05T16:15:00.000Z"), paid: false },
            { startedAt: new Date("2026-01-05T18:00:00.000Z"), endedAt: new Date("2026-01-05T18:30:00.000Z"), paid: false },
            { startedAt: new Date("2026-01-05T20:00:00.000Z"), endedAt: new Date("2026-01-05T20:10:00.000Z"), paid: true },
          ],
        }),
      ],
      policy(),
      NY,
    );
    expect(day.breakMinutesDeducted).toBe(45);
    expect(day.workedMinutes).toBe(480 - 45);
  });

  it("clamps a break that spans the clock-out", () => {
    const day = calculateDay(
      "2026-01-05",
      [
        punch({
          clockInAt: new Date("2026-01-05T14:00:00.000Z"),
          clockOutAt: new Date("2026-01-05T16:30:00.000Z"),
          breaks: [
            { startedAt: new Date("2026-01-05T16:00:00.000Z"), endedAt: new Date("2026-01-05T17:30:00.000Z"), paid: false },
          ],
        }),
      ],
      policy(),
      NY,
    );
    expect(day.breakMinutesDeducted).toBe(30);
    expect(day.workedMinutes).toBe(120);
  });

  it("uses the scheduled break length when the policy asks for it", () => {
    const day = calculateDay(
      "2026-01-05",
      [
        punch({
          clockInAt: new Date("2026-01-05T14:00:00.000Z"),
          clockOutAt: new Date("2026-01-05T22:00:00.000Z"),
          scheduledBreakMinutes: 30,
        }),
      ],
      policy({ breakDeductionRule: "SCHEDULED" }),
      NY,
    );
    expect(day.breakMinutesDeducted).toBe(30);
    expect(day.workedMinutes).toBe(450);
  });
});

describe("missing and orphaned punches", () => {
  it("flags a clock-in without a clock-out and counts no hours", () => {
    const day = calculateDay("2026-01-05", [punch({ clockOutAt: null })], policy(), NY);
    expect(day.missingPunchFlag).toBe(true);
    expect(day.workedMinutes).toBe(0);
    expect(day.issues).toContain("MISSING_CLOCK_OUT");
  });

  it("flags a punch with no scheduled shift as orphaned but keeps its hours", () => {
    const day = calculateDay("2026-01-05", [punch({})], policy(), NY);
    expect(day.issues).toContain("ORPHANED_PUNCH");
    expect(day.workedMinutes).toBe(480);
  });

  it("flags a gap longer than the policy threshold", () => {
    const day = calculateDay(
      "2026-01-05",
      [
        punch({
          id: "a",
          clockInAt: new Date("2026-01-05T14:00:00.000Z"),
          clockOutAt: new Date("2026-01-05T17:00:00.000Z"),
          scheduledStartAt: new Date("2026-01-05T14:00:00.000Z"),
          scheduledEndAt: new Date("2026-01-05T17:00:00.000Z"),
        }),
        punch({
          id: "b",
          clockInAt: new Date("2026-01-05T20:30:00.000Z"),
          clockOutAt: new Date("2026-01-05T23:00:00.000Z"),
          scheduledStartAt: new Date("2026-01-05T20:30:00.000Z"),
          scheduledEndAt: new Date("2026-01-05T23:00:00.000Z"),
        }),
      ],
      policy({ gapThresholdMinutes: 180 }),
      NY,
    );
    expect(day.longGapFlag).toBe(true);
    expect(day.workedMinutes).toBe(330);
  });
});

describe("idempotency", () => {
  it("produces identical output when the same attendance data is recalculated", () => {
    const input = {
      timezone: NY,
      policies: [policy({ dailyThresholdMinutes: 480, weeklyThresholdMinutes: 2400 })],
      punches: [
        punch({ id: "a" }),
        punch({
          id: "b",
          clockInAt: new Date("2026-01-06T14:00:00.000Z"),
          clockOutAt: new Date("2026-01-06T23:30:00.000Z"),
          breaks: [
            { startedAt: new Date("2026-01-06T18:00:00.000Z"), endedAt: new Date("2026-01-06T18:30:00.000Z"), paid: false },
          ],
        }),
      ],
    };
    const first = calculateTimesheet(input);
    const second = calculateTimesheet(input);
    expect(second).toEqual(first);
    expect(second.flatMap((day) => day.sourceAttendanceIds).sort()).toEqual(["a", "b"]);
    expect(CALCULATION_VERSION).toBe(1);
  });
});
