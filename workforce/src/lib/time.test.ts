import { describe, expect, it } from "vitest";

import {
  addDaysISO,
  addMonthsISO,
  businessDate,
  dateRangeISO,
  daysBetweenISO,
  elapsedMinutes,
  endOfMonthISO,
  formatDuration,
  formatShiftRange,
  formatTime,
  isISODate,
  minutesSinceMidnight,
  minutesToLabel,
  minutesToTimeInput,
  monthGridISO,
  paidMinutes,
  relativeDayLabel,
  startOfWeekISO,
  timeInputToMinutes,
  weekDatesISO,
  zonedTimeToUtc,
} from "./time";

const NY = "America/New_York";
const LA = "America/Los_Angeles";
const TOKYO = "Asia/Tokyo";

describe("business dates", () => {
  it("derives the date in the location's timezone, not the server's", () => {
    // 2026-12-08 02:30 UTC is still Dec 7 in New York and already Dec 8 in Tokyo.
    const instant = new Date("2026-12-08T02:30:00.000Z");
    expect(businessDate(instant, NY)).toBe("2026-12-07");
    expect(businessDate(instant, TOKYO)).toBe("2026-12-08");
  });

  it("handles an overnight shift landing on the next business date", () => {
    const start = zonedTimeToUtc("2026-12-10", 22, 0, NY);
    const end = zonedTimeToUtc("2026-12-11", 6, 0, NY);

    expect(businessDate(start, NY)).toBe("2026-12-10");
    expect(businessDate(end, NY)).toBe("2026-12-11");
    expect(elapsedMinutes(start, end)).toBe(8 * 60);
  });

  it("validates ISO dates strictly", () => {
    expect(isISODate("2026-12-07")).toBe(true);
    expect(isISODate("2026-13-01")).toBe(false);
    expect(isISODate("07/12/2026")).toBe(false);
    expect(isISODate("")).toBe(false);
    expect(isISODate(undefined)).toBe(false);
  });

  it("computes minutes since midnight per timezone", () => {
    const instant = new Date("2026-12-08T02:30:00.000Z");
    expect(minutesSinceMidnight(instant, NY)).toBe(21 * 60 + 30);
    expect(minutesSinceMidnight(instant, TOKYO)).toBe(11 * 60 + 30);
  });
});

describe("daylight saving transitions", () => {
  it("fall back: an overnight shift has one extra elapsed hour", () => {
    // US DST ends 2026-11-01 at 02:00 local.
    const start = zonedTimeToUtc("2026-10-31", 22, 0, NY);
    const end = zonedTimeToUtc("2026-11-01", 6, 0, NY);
    expect(elapsedMinutes(start, end)).toBe(9 * 60);
    expect(formatTime(start, NY)).toBe("10:00 PM");
    expect(formatTime(end, NY)).toBe("6:00 AM");
  });

  it("spring forward: an overnight shift has one fewer elapsed hour", () => {
    // US DST starts 2026-03-08 at 02:00 local.
    const start = zonedTimeToUtc("2026-03-07", 22, 0, NY);
    const end = zonedTimeToUtc("2026-03-08", 6, 0, NY);
    expect(elapsedMinutes(start, end)).toBe(7 * 60);
  });

  it("renders wall-clock times correctly on both sides of a transition", () => {
    expect(formatTime(zonedTimeToUtc("2026-11-01", 1, 30, NY), NY)).toBe("1:30 AM");
    expect(formatTime(zonedTimeToUtc("2026-11-01", 3, 30, NY), NY)).toBe("3:30 AM");
  });

  it("formats the same instant differently by timezone", () => {
    const instant = zonedTimeToUtc("2026-12-07", 9, 0, NY);
    expect(formatTime(instant, NY)).toBe("9:00 AM");
    expect(formatTime(instant, LA)).toBe("6:00 AM");
  });
});

describe("shift durations", () => {
  it("subtracts unpaid breaks from paid time", () => {
    const start = new Date("2026-12-07T16:00:00.000Z");
    const end = new Date("2026-12-07T23:30:00.000Z");
    expect(elapsedMinutes(start, end)).toBe(450);
    expect(paidMinutes(start, end, 30)).toBe(420);
    expect(formatDuration(420)).toBe("7h");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(90)).toBe("1h 30m");
  });

  it("never returns a negative paid duration", () => {
    const start = new Date("2026-12-07T16:00:00.000Z");
    const end = new Date("2026-12-07T17:00:00.000Z");
    expect(paidMinutes(start, end, 120)).toBe(0);
  });

  it("marks overnight ranges with +1 day", () => {
    const start = zonedTimeToUtc("2026-12-10", 22, 0, NY);
    const end = zonedTimeToUtc("2026-12-11", 6, 0, NY);
    expect(formatShiftRange(start, end, NY, "2026-12-10")).toBe("10:00 PM – 6:00 AM (+1 day)");
    expect(formatShiftRange(start, end, NY, "2026-12-11")).toBe("10:00 PM – 6:00 AM");
  });
});

describe("calendar helpers", () => {
  it("starts weeks on Monday", () => {
    expect(startOfWeekISO("2026-12-07")).toBe("2026-12-07"); // Monday
    expect(startOfWeekISO("2026-12-13")).toBe("2026-12-07"); // Sunday
    expect(startOfWeekISO("2026-12-09")).toBe("2026-12-07");
  });

  it("lists the seven dates of a week", () => {
    expect(weekDatesISO("2026-12-07")).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
  });

  it("builds a six-week month grid containing the anchor date", () => {
    const grid = monthGridISO("2026-12-15");
    expect(grid).toHaveLength(6);
    expect(grid.every((week) => week.length === 7)).toBe(true);
    expect(grid.flat()).toContain("2026-12-15");
    expect(grid[0][0]).toBe("2026-11-30"); // Monday before Dec 1
  });

  it("moves months without overflowing", () => {
    expect(addMonthsISO("2026-01-31", 1)).toBe("2026-02-01");
    expect(addMonthsISO("2026-12-15", 1)).toBe("2027-01-01");
    expect(addMonthsISO("2026-01-15", -1)).toBe("2025-12-01");
    expect(endOfMonthISO(2026, 1)).toBe("2026-02-28");
    expect(endOfMonthISO(2028, 1)).toBe("2028-02-29");
  });

  it("adds days across month and year boundaries", () => {
    expect(addDaysISO("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysISO("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetweenISO("2026-12-07", "2026-12-14")).toBe(7);
  });

  it("builds inclusive date ranges", () => {
    expect(dateRangeISO("2026-12-07", "2026-12-09")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(dateRangeISO("2026-12-09", "2026-12-07")).toEqual([]);
  });

  it("labels relative days", () => {
    expect(relativeDayLabel("2026-12-07", "2026-12-07")).toBe("Today");
    expect(relativeDayLabel("2026-12-08", "2026-12-07")).toBe("Tomorrow");
    expect(relativeDayLabel("2026-12-09", "2026-12-07")).toBe("In 2 days");
  });
});

describe("time input helpers", () => {
  it("round-trips HH:mm values", () => {
    expect(timeInputToMinutes("09:30")).toBe(570);
    expect(timeInputToMinutes("23:59")).toBe(1439);
    expect(timeInputToMinutes("24:00")).toBeNull();
    expect(timeInputToMinutes("9:30")).toBeNull();
    expect(minutesToTimeInput(570)).toBe("09:30");
    expect(minutesToTimeInput(null)).toBe("");
    expect(minutesToLabel(0)).toBe("12:00 AM");
    expect(minutesToLabel(570)).toBe("9:30 AM");
    expect(minutesToLabel(720)).toBe("12:00 PM");
    expect(minutesToLabel(1439)).toBe("11:59 PM");
  });
});
