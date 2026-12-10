import { describe, expect, it } from "vitest";

import { zonedTimeToUtc } from "@/lib/time";
import {
  decideShiftAssignment,
  evaluateShiftAvailability,
  type ApprovedTimeOff,
  type DatedAvailability,
  type WeeklyAvailability,
} from "@/lib/scheduling";

const TZ = "America/New_York";

const weekdayPattern: WeeklyAvailability[] = [
  { dayOfWeek: 0, isAvailable: false, startMinute: null, endMinute: null },
  { dayOfWeek: 1, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
  { dayOfWeek: 2, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
  { dayOfWeek: 3, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
  { dayOfWeek: 4, isAvailable: true, startMinute: 15 * 60, endMinute: 23 * 60 + 30 },
  { dayOfWeek: 5, isAvailable: true, startMinute: 10 * 60, endMinute: 20 * 60 },
  { dayOfWeek: 6, isAvailable: false, startMinute: null, endMinute: null },
];

function shiftOn(date: string, start: [number, number], end: [number, number], endDate = date) {
  return {
    businessDate: date,
    startAt: zonedTimeToUtc(date, start[0], start[1], TZ),
    endAt: zonedTimeToUtc(endDate, end[0], end[1], TZ),
  };
}

function evaluate(
  shift: ReturnType<typeof shiftOn>,
  overrides: {
    weekly?: WeeklyAvailability[];
    exceptions?: DatedAvailability[];
    approvedTimeOff?: ApprovedTimeOff[];
    timeOffBlocksAssignment?: boolean;
  } = {},
) {
  return evaluateShiftAvailability({
    shift,
    timeZone: TZ,
    weekly: overrides.weekly ?? weekdayPattern,
    exceptions: overrides.exceptions ?? [],
    approvedTimeOff: overrides.approvedTimeOff ?? [],
    timeOffBlocksAssignment: overrides.timeOffBlocksAssignment,
  });
}

describe("evaluateShiftAvailability — recurring availability", () => {
  it("accepts a shift inside the weekly window", () => {
    const result = evaluate(shiftOn("2026-12-07", [16, 0], [23, 0]));
    expect(result.status).toBe("OK");
    expect(result.conflicts).toEqual([]);
  });

  it("rejects a shift that starts before the window opens", () => {
    const result = evaluate(shiftOn("2026-12-07", [11, 0], [19, 0]));
    expect(result.status).toBe("CONFLICT");
    expect(result.conflicts.map((conflict) => conflict.code)).toContain("OUTSIDE_WINDOW");
  });

  it("rejects a shift on a day marked unavailable", () => {
    const result = evaluate(shiftOn("2026-12-12", [11, 0], [19, 0]));
    expect(result.conflicts.map((conflict) => conflict.code)).toContain("UNAVAILABLE_DAY");
  });

  it("treats a weekday with no saved row as available all day", () => {
    const result = evaluate(shiftOn("2026-12-07", [0, 30], [23, 30]), { weekly: [] });
    expect(result.status).toBe("OK");
  });
});

describe("evaluateShiftAvailability — exceptions and overnight shifts", () => {
  it("lets a dated exception open a normally unavailable day", () => {
    const result = evaluate(shiftOn("2026-12-12", [11, 0], [19, 0]), {
      exceptions: [{ date: "2026-12-12", isAvailable: true, startMinute: 10 * 60, endMinute: 20 * 60 }],
    });
    expect(result.status).toBe("OK");
  });

  it("lets a dated exception close a normally available day", () => {
    const result = evaluate(shiftOn("2026-12-07", [16, 0], [23, 0]), {
      exceptions: [{ date: "2026-12-07", isAvailable: false, startMinute: null, endMinute: null }],
    });
    expect(result.conflicts.map((conflict) => conflict.date)).toContain("2026-12-07");
  });

  it("checks both dates of an overnight shift", () => {
    const result = evaluate(shiftOn("2026-12-10", [22, 0], [6, 0], "2026-12-11"));
    expect(result.status).toBe("CONFLICT");
    // Thursday runs past the 23:30 close; Friday 00:00–06:00 is outside the
    // 10:00–20:00 Friday window. Both dates are evaluated separately.
    expect(result.conflicts).toHaveLength(2);
    expect(result.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: "2026-12-10", code: "OUTSIDE_WINDOW" }),
        expect.objectContaining({ date: "2026-12-11", code: "OUTSIDE_WINDOW" }),
      ]),
    );
  });

  it("does not flag a zero-length segment when a shift ends at midnight", () => {
    const result = evaluate(shiftOn("2026-12-10", [16, 0], [23, 30]), {
      exceptions: [{ date: "2026-12-11", isAvailable: false, startMinute: null, endMinute: null }],
    });
    expect(result.status).toBe("OK");
  });
});

describe("evaluateShiftAvailability — time off and DST", () => {
  it("flags an approved time-off range covering the shift date", () => {
    const result = evaluate(shiftOn("2026-12-09", [16, 0], [23, 0]), {
      approvedTimeOff: [{ startDate: "2026-12-08", endDate: "2026-12-10", typeName: "Vacation" }],
    });
    expect(result.conflicts.map((conflict) => conflict.code)).toContain("APPROVED_TIME_OFF");
  });

  it("ignores time off when the policy disables it", () => {
    const result = evaluate(shiftOn("2026-12-09", [16, 0], [23, 0]), {
      approvedTimeOff: [{ startDate: "2026-12-08", endDate: "2026-12-10" }],
      timeOffBlocksAssignment: false,
    });
    expect(result.status).toBe("OK");
  });

  it("keeps wall-clock availability correct across the spring DST change", () => {
    const result = evaluate(shiftOn("2026-03-08", [1, 0], [4, 0]), {
      weekly: [
        { dayOfWeek: 0, isAvailable: true, startMinute: 0, endMinute: 24 * 60 },
        ...weekdayPattern.slice(1),
      ],
    });
    expect(result.status).toBe("OK");
  });

  it("keeps wall-clock availability correct across the fall DST change", () => {
    const result = evaluate(shiftOn("2026-11-01", [0, 30], [3, 30]), {
      weekly: [
        { dayOfWeek: 0, isAvailable: true, startMinute: 0, endMinute: 4 * 60 },
        ...weekdayPattern.slice(1),
      ],
    });
    expect(result.status).toBe("OK");
  });
});

describe("decideShiftAssignment — configurable override rules", () => {
  const conflictEvaluation = {
    status: "CONFLICT" as const,
    conflicts: [{ date: "2026-12-07", code: "UNAVAILABLE_DAY" as const, message: "Not available." }],
  };
  const okEvaluation = { status: "OK" as const, conflicts: [] };

  it("allows conflicts when enforcement is off", () => {
    const decision = decideShiftAssignment({
      evaluation: conflictEvaluation,
      policy: { availabilityEnforcement: "OFF" },
    });
    expect(decision.allowed).toBe(true);
    expect(decision.status).toBe("OK");
  });

  it("warns but allows in warn mode", () => {
    const decision = decideShiftAssignment({
      evaluation: conflictEvaluation,
      policy: { availabilityEnforcement: "WARN" },
    });
    expect(decision.allowed).toBe(true);
    expect(decision.status).toBe("CONFLICT");
  });

  it("blocks conflicts in strict mode", () => {
    const decision = decideShiftAssignment({
      evaluation: conflictEvaluation,
      policy: { availabilityEnforcement: "STRICT" },
    });
    expect(decision.allowed).toBe(false);
    expect(decision.status).toBe("CONFLICT");
  });

  it("accepts a documented override in strict mode", () => {
    const decision = decideShiftAssignment({
      evaluation: conflictEvaluation,
      policy: { availabilityEnforcement: "STRICT", allowOverride: true, requireOverrideNote: true },
      override: { note: "Employee agreed to cover the closing shift." },
    });
    expect(decision.allowed).toBe(true);
    expect(decision.status).toBe("OVERRIDDEN");
    expect(decision.overrideApplied).toBe(true);
  });

  it("rejects a blank override note when a note is required", () => {
    const decision = decideShiftAssignment({
      evaluation: conflictEvaluation,
      policy: { availabilityEnforcement: "STRICT", allowOverride: true, requireOverrideNote: true },
      override: { note: "   " },
    });
    expect(decision.allowed).toBe(false);
    expect(decision.overrideApplied).toBe(false);
  });

  it("honours a policy that forbids overrides", () => {
    const decision = decideShiftAssignment({
      evaluation: conflictEvaluation,
      policy: { availabilityEnforcement: "STRICT", allowOverride: false },
      override: { note: "Manager wants to override." },
    });
    expect(decision.allowed).toBe(false);
    expect(decision.status).toBe("CONFLICT");
  });

  it("allows a clean shift without an override", () => {
    const decision = decideShiftAssignment({
      evaluation: okEvaluation,
      policy: { availabilityEnforcement: "STRICT" },
    });
    expect(decision.allowed).toBe(true);
    expect(decision.status).toBe("OK");
  });
});
