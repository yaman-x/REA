import { describe, expect, it } from "vitest";

import {
  evaluateExchangeSides,
  evaluateReplacementSide,
  weeklyScheduledMinutes,
  type SwapEmployee,
  type SwapPolicy,
  type SwapShift,
} from "@/lib/swap-engine";

const policy: SwapPolicy = {
  minimumRestMinutes: 600,
  maxWeeklyMinutes: 0,
  timeOffBlocksAssignment: true,
};

// Monday 2026-12-14 in UTC for the tests.
const shift = (overrides: Partial<SwapShift> = {}): SwapShift => ({
  id: "shift-1",
  employeeId: "emp-1",
  businessDate: "2026-12-14",
  startAt: new Date("2026-12-14T16:00:00.000Z"),
  endAt: new Date("2026-12-14T23:00:00.000Z"),
  breakMinutes: 30,
  status: "SCHEDULED",
  locationId: "loc-1",
  departmentId: "dept-1",
  positionId: "pos-1",
  ...overrides,
});

const employee = (overrides: Partial<SwapEmployee> = {}): SwapEmployee => ({
  id: "emp-2",
  name: "Nina Patel",
  status: "ACTIVE",
  positionId: "pos-1",
  departmentId: "dept-1",
  locationIds: ["loc-1"],
  timeZone: "UTC",
  weekly: [],
  exceptions: [],
  approvedTimeOff: [],
  ...overrides,
});

const base = {
  targetShift: shift(),
  candidate: employee(),
  otherShifts: [],
  schedulePublished: true,
  policy,
  now: new Date("2026-12-09T12:00:00.000Z"),
};

describe("evaluateReplacementSide", () => {
  it("accepts an eligible replacement", () => {
    const result = evaluateReplacementSide(base);
    expect(result.allowed).toBe(true);
    expect(result.conflicts).toHaveLength(0);
  });

  it("rejects a replacement outside the shift location", () => {
    const result = evaluateReplacementSide({
      ...base,
      candidate: employee({ locationIds: ["loc-2"] }),
    });
    expect(result.allowed).toBe(false);
    expect(result.conflicts.map((item) => item.code)).toContain("LOCATION_NOT_AUTHORIZED");
  });

  it("rejects a replacement without the required position", () => {
    const result = evaluateReplacementSide({
      ...base,
      candidate: employee({ positionId: "pos-9" }),
    });
    expect(result.conflicts.map((item) => item.code)).toContain("POSITION_MISMATCH");
  });

  it("rejects a replacement from another department", () => {
    const result = evaluateReplacementSide({
      ...base,
      candidate: employee({ departmentId: "dept-9" }),
    });
    expect(result.conflicts.map((item) => item.code)).toContain("DEPARTMENT_MISMATCH");
  });

  it("rejects an unavailable replacement", () => {
    const result = evaluateReplacementSide({
      ...base,
      candidate: employee({
        weekly: [{ dayOfWeek: 1, isAvailable: true, startMinute: 9 * 60, endMinute: 12 * 60 }],
      }),
    });
    expect(result.conflicts.map((item) => item.code)).toContain("AVAILABILITY");
  });

  it("rejects an approved time-off clash", () => {
    const result = evaluateReplacementSide({
      ...base,
      candidate: employee({
        approvedTimeOff: [{ startDate: "2026-12-14", endDate: "2026-12-14", typeName: "Vacation" }],
      }),
    });
    expect(result.conflicts.map((item) => item.code)).toContain("AVAILABILITY");
  });

  it("rejects an overlapping assignment", () => {
    const result = evaluateReplacementSide({
      ...base,
      otherShifts: [
        shift({
          id: "shift-2",
          startAt: new Date("2026-12-14T21:00:00.000Z"),
          endAt: new Date("2026-12-15T02:00:00.000Z"),
        }),
      ],
    });
    expect(result.conflicts.map((item) => item.code)).toContain("OVERLAP");
  });

  it("rejects a shift that breaks the rest period", () => {
    const result = evaluateReplacementSide({
      ...base,
      otherShifts: [
        shift({
          id: "shift-3",
          startAt: new Date("2026-12-15T00:00:00.000Z"),
          endAt: new Date("2026-12-15T04:00:00.000Z"),
        }),
      ],
    });
    expect(result.conflicts.map((item) => item.code)).toContain("REST_PERIOD");
  });

  it("rejects a shift that exceeds the weekly hour cap", () => {
    const result = evaluateReplacementSide({
      ...base,
      policy: { ...policy, maxWeeklyMinutes: 5 * 60 },
    });
    expect(result.conflicts.map((item) => item.code)).toContain("MAX_HOURS");
  });

  it("rejects a cancelled shift and an unpublished schedule", () => {
    const cancelled = evaluateReplacementSide({
      ...base,
      targetShift: shift({ status: "CANCELLED" }),
    });
    expect(cancelled.conflicts.map((item) => item.code)).toContain("SHIFT_CANCELLED");

    const locked = evaluateReplacementSide({ ...base, schedulePublished: false });
    expect(locked.conflicts.map((item) => item.code)).toContain("SCHEDULE_LOCKED");
  });

  it("rejects a past shift", () => {
    const result = evaluateReplacementSide({
      ...base,
      targetShift: shift({
        startAt: new Date("2026-12-08T16:00:00.000Z"),
        endAt: new Date("2026-12-08T23:00:00.000Z"),
      }),
    });
    expect(result.conflicts.map((item) => item.code)).toContain("SHIFT_PAST");
  });
});

describe("weeklyScheduledMinutes", () => {
  it("counts only shifts in the target business week", () => {
    const thisWeek = shift({ id: "a" });
    const nextWeek = shift({
      id: "b",
      businessDate: "2026-12-21",
      startAt: new Date("2026-12-21T16:00:00.000Z"),
      endAt: new Date("2026-12-21T23:00:00.000Z"),
    });
    const target = shift({ id: "target", startAt: new Date("2026-12-18T16:00:00.000Z"), endAt: new Date("2026-12-18T23:00:00.000Z") });
    expect(weeklyScheduledMinutes([thisWeek, nextWeek], target)).toBe(390 + 390);
  });
});

describe("evaluateExchangeSides", () => {
  it("checks both directions and reports which side fails", () => {
    const offered = shift({ id: "offered" });
    const exchange = shift({
      id: "exchange",
      employeeId: "emp-2",
      startAt: new Date("2026-12-15T16:00:00.000Z"),
      endAt: new Date("2026-12-15T23:00:00.000Z"),
    });

    const result = evaluateExchangeSides({
      offeredShift: offered,
      offeredSchedulePublished: true,
      offeredOwner: employee({ id: "emp-1", name: "Maya Chen" }),
      offeredOwnerOtherShifts: [],
      exchangeShift: exchange,
      exchangeSchedulePublished: true,
      replacement: employee({ id: "emp-2", name: "Nina Patel" }),
      replacementOtherShifts: [],
      policy,
      now: new Date("2026-12-09T12:00:00.000Z"),
    });

    expect(result.allowed).toBe(true);
    expect(result.offeredConflicts).toHaveLength(0);
    expect(result.exchangeConflicts).toHaveLength(0);
  });

  it("blocks the exchange when the requester cannot take the exchange shift", () => {
    const offered = shift({ id: "offered" });
    const exchange = shift({
      id: "exchange",
      employeeId: "emp-2",
      startAt: new Date("2026-12-15T16:00:00.000Z"),
      endAt: new Date("2026-12-15T23:00:00.000Z"),
    });

    const result = evaluateExchangeSides({
      offeredShift: offered,
      offeredSchedulePublished: true,
      offeredOwner: employee({ id: "emp-1", positionId: "pos-9", name: "Maya Chen" }),
      offeredOwnerOtherShifts: [],
      exchangeShift: exchange,
      exchangeSchedulePublished: true,
      replacement: employee({ id: "emp-2", name: "Nina Patel" }),
      replacementOtherShifts: [],
      policy,
      now: new Date("2026-12-09T12:00:00.000Z"),
    });

    expect(result.allowed).toBe(false);
    expect(result.exchangeConflicts.map((item) => item.code)).toContain("POSITION_MISMATCH");
  });
});
