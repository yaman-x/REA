import { describe, expect, it } from "vitest";

import {
  attendanceExceptions,
  attendanceStatus,
  computeAttendanceMetrics,
  lateMinutes,
  validateCorrectionTiming,
  type AttendancePolicyValues,
} from "@/lib/attendance";
import { ATTENDANCE_STATUSES } from "@/lib/domain";
import { zonedTimeToUtc } from "@/lib/time";

const POLICY: AttendancePolicyValues = {
  earlyClockInMinutes: 15,
  graceMinutes: 5,
  earlyDepartureGraceMinutes: 5,
  missedClockInMinutes: 45,
  missingClockOutMinutes: 90,
  absenceAfterMinutes: 240,
  verificationMode: "NONE",
};

function status(overrides: Partial<Parameters<typeof attendanceStatus>[0]> = {}) {
  return attendanceStatus({
    now: new Date("2026-03-10T18:00:00.000Z"),
    shiftStatus: "SCHEDULED",
    approvedTimeOff: false,
    scheduledStartAt: new Date("2026-03-10T16:00:00.000Z"),
    scheduledEndAt: new Date("2026-03-10T23:00:00.000Z"),
    clockInAt: null,
    clockOutAt: null,
    hasActiveBreak: false,
    hasPendingCorrection: false,
    hasApprovedCorrection: false,
    policy: POLICY,
    ...overrides,
  });
}

describe("attendance status", () => {
  it("reports a completed on-time session as clocked out", () => {
    const clockInAt = new Date("2026-03-10T15:58:00.000Z");
    const clockOutAt = new Date("2026-03-10T23:02:00.000Z");
    expect(status({ now: new Date("2026-03-11T00:00:00.000Z"), clockInAt, clockOutAt })).toBe(
      ATTENDANCE_STATUSES.CLOCKED_OUT,
    );
  });

  it("flags a clock-in after the grace period as late", () => {
    const clockInAt = new Date("2026-03-10T16:14:00.000Z");
    const clockOutAt = new Date("2026-03-10T23:00:00.000Z");
    expect(status({ now: new Date("2026-03-11T00:00:00.000Z"), clockInAt, clockOutAt })).toBe(
      ATTENDANCE_STATUSES.LATE,
    );
    expect(lateMinutes(clockInAt, new Date("2026-03-10T16:00:00.000Z"), 5)).toBe(9);
  });

  it("treats a clock-in inside the grace period as on time", () => {
    const clockInAt = new Date("2026-03-10T16:05:00.000Z");
    const clockOutAt = new Date("2026-03-10T23:00:00.000Z");
    expect(status({ now: new Date("2026-03-11T00:00:00.000Z"), clockInAt, clockOutAt })).toBe(
      ATTENDANCE_STATUSES.CLOCKED_OUT,
    );
  });

  it("flags a clock-out before the end grace as an early departure", () => {
    const clockInAt = new Date("2026-03-10T15:58:00.000Z");
    const clockOutAt = new Date("2026-03-10T22:30:00.000Z");
    expect(status({ now: new Date("2026-03-11T00:00:00.000Z"), clockInAt, clockOutAt })).toBe(
      ATTENDANCE_STATUSES.EARLY_DEPARTURE,
    );
  });

  it("shows a working session and an active break", () => {
    const clockInAt = new Date("2026-03-10T15:58:00.000Z");
    expect(status({ now: new Date("2026-03-10T18:00:00.000Z"), clockInAt })).toBe(
      ATTENDANCE_STATUSES.WORKING,
    );
    expect(
      status({ now: new Date("2026-03-10T18:00:00.000Z"), clockInAt, hasActiveBreak: true }),
    ).toBe(ATTENDANCE_STATUSES.ON_BREAK);
  });

  it("reports not clocked in after the start and before the missed window", () => {
    expect(status({ now: new Date("2026-03-10T16:20:00.000Z") })).toBe(
      ATTENDANCE_STATUSES.NOT_CLOCKED_IN,
    );
  });

  it("reports a missed clock-in after the configured window", () => {
    expect(status({ now: new Date("2026-03-10T17:00:00.000Z") })).toBe(
      ATTENDANCE_STATUSES.MISSED_CLOCK_IN,
    );
  });

  it("does not mark absence at shift start", () => {
    const early = status({ now: new Date("2026-03-10T16:00:30.000Z") });
    const before = status({ now: new Date("2026-03-10T15:00:00.000Z") });
    expect(early).toBe(ATTENDANCE_STATUSES.NOT_CLOCKED_IN);
    expect(before).toBe(ATTENDANCE_STATUSES.SCHEDULED);
  });

  it("reports absence only after the absence window", () => {
    expect(status({ now: new Date("2026-03-10T19:59:00.000Z") })).toBe(
      ATTENDANCE_STATUSES.MISSED_CLOCK_IN,
    );
    expect(status({ now: new Date("2026-03-10T20:01:00.000Z") })).toBe(ATTENDANCE_STATUSES.ABSENT);
  });

  it("accounts for cancelled shifts and approved time off", () => {
    expect(status({ shiftStatus: "CANCELLED" })).toBe(ATTENDANCE_STATUSES.CANCELLED);
    expect(status({ approvedTimeOff: true })).toBe(ATTENDANCE_STATUSES.TIME_OFF);
  });

  it("reports a missing clock-out after the expected period", () => {
    const clockInAt = new Date("2026-03-10T16:00:00.000Z");
    expect(status({ now: new Date("2026-03-11T00:31:00.000Z"), clockInAt })).toBe(
      ATTENDANCE_STATUSES.MISSING_CLOCK_OUT,
    );
  });

  it("shows pending and corrected states for finished sessions", () => {
    const clockInAt = new Date("2026-03-10T15:58:00.000Z");
    const clockOutAt = new Date("2026-03-10T23:02:00.000Z");
    const now = new Date("2026-03-11T12:00:00.000Z");
    expect(status({ now, clockInAt, clockOutAt, hasPendingCorrection: true })).toBe(
      ATTENDANCE_STATUSES.PENDING_CORRECTION,
    );
    expect(status({ now, clockInAt, clockOutAt, hasApprovedCorrection: true })).toBe(
      ATTENDANCE_STATUSES.CORRECTED,
    );
  });
});

describe("attendance calculations", () => {
  it("deducts unpaid breaks only", () => {
    const metrics = computeAttendanceMetrics({
      clockInAt: new Date("2026-03-10T16:00:00.000Z"),
      clockOutAt: new Date("2026-03-10T23:00:00.000Z"),
      scheduledStartAt: new Date("2026-03-10T16:00:00.000Z"),
      scheduledEndAt: new Date("2026-03-10T23:00:00.000Z"),
      breaks: [
        { startedAt: new Date("2026-03-10T18:00:00.000Z"), endedAt: new Date("2026-03-10T18:30:00.000Z"), paid: false },
        { startedAt: new Date("2026-03-10T20:00:00.000Z"), endedAt: new Date("2026-03-10T20:10:00.000Z"), paid: true },
      ],
      now: new Date("2026-03-11T00:00:00.000Z"),
      policy: POLICY,
    });

    expect(metrics.elapsedMinutes).toBe(420);
    expect(metrics.unpaidBreakMinutes).toBe(30);
    expect(metrics.paidBreakMinutes).toBe(10);
    expect(metrics.workedMinutes).toBe(390);
    expect(metrics.differenceMinutes).toBe(-30);
  });

  it("counts an overnight shift correctly", () => {
    const startAt = zonedTimeToUtc("2026-03-06", 22, 0, "America/New_York");
    const endAt = zonedTimeToUtc("2026-03-07", 6, 0, "America/New_York");
    const metrics = computeAttendanceMetrics({
      clockInAt: startAt,
      clockOutAt: endAt,
      scheduledStartAt: startAt,
      scheduledEndAt: endAt,
      breaks: [{ startedAt: new Date(startAt.getTime() + 2 * 3600000), endedAt: new Date(startAt.getTime() + 2.5 * 3600000), paid: false }],
      now: endAt,
      policy: POLICY,
    });
    expect(metrics.elapsedMinutes).toBe(480);
    expect(metrics.workedMinutes).toBe(450);
  });

  it("uses absolute instants across daylight-saving transitions", () => {
    // Spring forward: 22:00 → 06:00 is 7 elapsed hours.
    const springStart = zonedTimeToUtc("2026-03-07", 22, 0, "America/New_York");
    const springEnd = zonedTimeToUtc("2026-03-08", 6, 0, "America/New_York");
    expect(Math.round((springEnd.getTime() - springStart.getTime()) / 60000)).toBe(420);

    // Fall back: 22:00 → 06:00 is 9 elapsed hours.
    const fallStart = zonedTimeToUtc("2026-10-31", 22, 0, "America/New_York");
    const fallEnd = zonedTimeToUtc("2026-11-01", 6, 0, "America/New_York");
    expect(Math.round((fallEnd.getTime() - fallStart.getTime()) / 60000)).toBe(540);
  });

  it("reports an incomplete break without guessing its length", () => {
    const metrics = computeAttendanceMetrics({
      clockInAt: new Date("2026-03-10T16:00:00.000Z"),
      clockOutAt: new Date("2026-03-10T20:00:00.000Z"),
      breaks: [{ startedAt: new Date("2026-03-10T18:00:00.000Z"), endedAt: null, paid: false }],
      now: new Date("2026-03-10T21:00:00.000Z"),
      policy: POLICY,
    });
    expect(metrics.unpaidBreakMinutes).toBe(0);
    expect(metrics.incompleteBreaks).toBe(1);
    expect(metrics.activeBreak).not.toBeNull();
  });

  it("builds manager exceptions from the current state", () => {
    const clockInAt = new Date("2026-03-10T16:20:00.000Z");
    const clockOutAt = new Date("2026-03-10T22:30:00.000Z");
    const now = new Date("2026-03-11T01:00:00.000Z");
    const metrics = computeAttendanceMetrics({
      clockInAt,
      clockOutAt,
      scheduledStartAt: new Date("2026-03-10T16:00:00.000Z"),
      scheduledEndAt: new Date("2026-03-10T23:00:00.000Z"),
      breaks: [],
      now,
      policy: POLICY,
    });
    const state = status({ now, clockInAt, clockOutAt });
    const exceptions = attendanceExceptions({
      status: state,
      metrics,
      scheduledStartAt: new Date("2026-03-10T16:00:00.000Z"),
      scheduledEndAt: new Date("2026-03-10T23:00:00.000Z"),
      policy: POLICY,
    });
    expect(state).toBe(ATTENDANCE_STATUSES.EARLY_DEPARTURE);
    expect(exceptions.some((row) => row.code === "EARLY_DEPARTURE")).toBe(true);
  });
});

describe("correction timing", () => {
  const now = new Date("2026-03-11T12:00:00.000Z");

  it("rejects a future corrected time", () => {
    expect(
      validateCorrectionTiming({
        field: "CLOCK_IN",
        proposedValue: new Date("2026-03-11T13:00:00.000Z"),
        now,
        clockInAt: new Date("2026-03-10T16:00:00.000Z"),
        clockOutAt: new Date("2026-03-10T23:00:00.000Z"),
      }),
    ).toMatch(/future/);
  });

  it("rejects a clock-out before the clock-in", () => {
    expect(
      validateCorrectionTiming({
        field: "CLOCK_OUT",
        proposedValue: new Date("2026-03-10T15:00:00.000Z"),
        now,
        clockInAt: new Date("2026-03-10T16:00:00.000Z"),
        clockOutAt: null,
      }),
    ).toMatch(/later than the clock-in/);
  });

  it("rejects a break end before its start", () => {
    expect(
      validateCorrectionTiming({
        field: "BREAK_END",
        proposedValue: new Date("2026-03-10T17:00:00.000Z"),
        now,
        clockInAt: new Date("2026-03-10T16:00:00.000Z"),
        clockOutAt: new Date("2026-03-10T23:00:00.000Z"),
        breakStartAt: new Date("2026-03-10T18:00:00.000Z"),
      }),
    ).toMatch(/later than the break start/);
  });

  it("accepts a coherent correction", () => {
    expect(
      validateCorrectionTiming({
        field: "CLOCK_OUT",
        proposedValue: new Date("2026-03-10T23:15:00.000Z"),
        now,
        clockInAt: new Date("2026-03-10T16:00:00.000Z"),
        clockOutAt: null,
      }),
    ).toBeNull();
  });
});
