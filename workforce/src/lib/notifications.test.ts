import { describe, expect, it } from "vitest";

import { NOTIFICATION_TYPES } from "@/lib/domain";
import {
  CRITICAL_NOTIFICATION_TYPES,
  MAX_DELIVERY_ATTEMPTS,
  RETRY_BACKOFF_SECONDS,
  dedupeVersionHash,
  nextDeliveryState,
  reminderLeadHours,
  validateTarget,
} from "@/lib/notifications";

describe("dedupe version hash", () => {
  it("is stable for the same event and different for another version", () => {
    const first = dedupeVersionHash("SWAP_UPDATE", "swap-1", "approved");
    expect(dedupeVersionHash("SWAP_UPDATE", "swap-1", "approved")).toBe(first);
    expect(dedupeVersionHash("SWAP_UPDATE", "swap-1", "rejected")).not.toBe(first);
    expect(dedupeVersionHash("SWAP_UPDATE", "swap-2", "approved")).not.toBe(first);
  });
});

describe("delivery retry policy", () => {
  it("retries with growing backoff and fails after the last attempt", () => {
    const attempts = 0;
    const first = nextDeliveryState(attempts, { ok: false, error: "write failed" });
    expect(first.status).toBe("PENDING");
    expect(first.attempts).toBe(1);
    const firstDelay =
      (first.nextAttemptAt!.getTime() - Date.now()) / 1000;
    expect(firstDelay).toBeGreaterThan(RETRY_BACKOFF_SECONDS[0] - 5);
    expect(firstDelay).toBeLessThan(RETRY_BACKOFF_SECONDS[0] + 5);

    let state = first;
    for (let index = 1; index < MAX_DELIVERY_ATTEMPTS; index += 1) {
      state = nextDeliveryState(state.attempts, { ok: false, error: "write failed" });
    }
    expect(state.attempts).toBe(MAX_DELIVERY_ATTEMPTS);
    expect(state.status).toBe("FAILED");
    expect(state.nextAttemptAt).toBeNull();
    expect(state.error).toBe("write failed");
  });

  it("marks a successful attempt delivered and clears the retry", () => {
    const state = nextDeliveryState(3, { ok: true });
    expect(state).toEqual({ attempts: 4, status: "DELIVERED", nextAttemptAt: null, error: null });
  });
});

describe("critical notification types", () => {
  it("protects decisions and schedule changes", () => {
    expect(CRITICAL_NOTIFICATION_TYPES.has(NOTIFICATION_TYPES.TIME_OFF_REJECTED)).toBe(true);
    expect(CRITICAL_NOTIFICATION_TYPES.has(NOTIFICATION_TYPES.SHIFT_CANCELLED)).toBe(true);
    expect(CRITICAL_NOTIFICATION_TYPES.has(NOTIFICATION_TYPES.TIMESHEET_REJECTED)).toBe(true);
  });

  it("allows reminders and announcements to be turned off", () => {
    expect(CRITICAL_NOTIFICATION_TYPES.has(NOTIFICATION_TYPES.SHIFT_REMINDER)).toBe(false);
    expect(CRITICAL_NOTIFICATION_TYPES.has(NOTIFICATION_TYPES.ANNOUNCEMENT)).toBe(false);
  });
});

describe("announcement targeting", () => {
  it("accepts tenant-wide and rejects an empty role or location", () => {
    expect(validateTarget("ALL", null)).toEqual({ targetType: "ALL", targetValue: null });
    expect(validateTarget("ROLE", "MANAGER")).toEqual({ targetType: "ROLE", targetValue: "MANAGER" });
    expect(() => validateTarget("ROLE", "")).toThrow();
    expect(() => validateTarget("LOCATION", "")).toThrow();
    expect(() => validateTarget("ROLE", "SUPERUSER")).toThrow();
    expect(() => validateTarget("TEAM", null)).toThrow();
  });
});

describe("reminder lead times", () => {
  it("parses a comma list and falls back to 24h and 2h", () => {
    const original = process.env.SHIFT_REMINDER_LEAD_HOURS;
    process.env.SHIFT_REMINDER_LEAD_HOURS = "48, 24, 2";
    expect(reminderLeadHours()).toEqual([48, 24, 2]);
    process.env.SHIFT_REMINDER_LEAD_HOURS = "nonsense";
    expect(reminderLeadHours()).toEqual([24, 2]);
    if (original === undefined) delete process.env.SHIFT_REMINDER_LEAD_HOURS;
    else process.env.SHIFT_REMINDER_LEAD_HOURS = original;
  });
});
