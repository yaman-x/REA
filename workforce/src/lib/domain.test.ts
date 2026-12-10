import { describe, expect, it } from "vitest";

import {
  CANCELLABLE_SWAP,
  CANCELLABLE_TIME_OFF,
  SWAP_STATUSES,
  TIME_OFF_STATUSES,
  shiftLifecycle,
} from "./domain";

const now = new Date("2026-12-07T18:00:00.000Z");

function shift(overrides: Partial<{ startAt: Date; endAt: Date; status: string }> = {}) {
  return {
    startAt: new Date("2026-12-07T16:00:00.000Z"),
    endAt: new Date("2026-12-07T23:00:00.000Z"),
    status: "SCHEDULED",
    ...overrides,
  };
}

describe("shiftLifecycle", () => {
  it("marks a future shift as upcoming", () => {
    expect(
      shiftLifecycle(
        shift({ startAt: new Date("2026-12-07T20:00:00.000Z"), endAt: new Date("2026-12-08T02:00:00.000Z") }),
        now,
      ),
    ).toBe("upcoming");
  });

  it("marks a shift inside its window as in progress", () => {
    expect(
      shiftLifecycle(
        shift({ startAt: new Date("2026-12-07T17:00:00.000Z"), endAt: new Date("2026-12-07T20:00:00.000Z") }),
        now,
      ),
    ).toBe("in_progress");
  });

  it("marks a finished shift as completed", () => {
    expect(
      shiftLifecycle(
        shift({ startAt: new Date("2026-12-07T10:00:00.000Z"), endAt: new Date("2026-12-07T16:00:00.000Z") }),
        now,
      ),
    ).toBe("completed");
  });

  it("cancellation wins over timing", () => {
    expect(shiftLifecycle(shift({ status: "CANCELLED" }), now)).toBe("cancelled");
  });

  it("treats the exact end instant as completed", () => {
    expect(shiftLifecycle(shift({ endAt: now }), now)).toBe("completed");
  });
});

describe("cancellation rules", () => {
  it("only pending time-off requests can be withdrawn", () => {
    expect(CANCELLABLE_TIME_OFF.has(TIME_OFF_STATUSES.PENDING)).toBe(true);
    expect(CANCELLABLE_TIME_OFF.has(TIME_OFF_STATUSES.APPROVED)).toBe(false);
    expect(CANCELLABLE_TIME_OFF.has(TIME_OFF_STATUSES.REJECTED)).toBe(false);
    expect(CANCELLABLE_TIME_OFF.has(TIME_OFF_STATUSES.CANCELLED)).toBe(false);
  });

  it("pending and accepted swaps can be withdrawn; approved cannot", () => {
    expect(CANCELLABLE_SWAP.has(SWAP_STATUSES.PENDING)).toBe(true);
    expect(CANCELLABLE_SWAP.has(SWAP_STATUSES.ACCEPTED)).toBe(true);
    expect(CANCELLABLE_SWAP.has(SWAP_STATUSES.APPROVED)).toBe(false);
    expect(CANCELLABLE_SWAP.has(SWAP_STATUSES.REJECTED)).toBe(false);
  });
});
