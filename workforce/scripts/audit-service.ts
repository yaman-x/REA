/*
 * Phase 15 audit — service/integration level.
 *
 * Covers the parts the HTTP layer cannot reach directly:
 *   - duplicate prevention under real concurrent writers (20 at once)
 *   - retry/backoff policy and terminal failure
 *   - overtime, rounding and grace maths with independently derived expectations
 *   - timezone display and DST arithmetic
 *
 * Run:
 *   DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55432/workforce?schema=public" \
 *     ./node_modules/.bin/tsx scripts/audit-service.ts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";

import {
  createNotification,
  nextDeliveryState,
  RETRY_BACKOFF_SECONDS,
  MAX_DELIVERY_ATTEMPTS,
  dedupeVersionHash,
  setNotificationPreference,
} from "../src/lib/notifications";
import {
  calculateTimesheet,
  roundInstant,
  roundPunch,
  type TimesheetPolicyRules,
  type TimesheetPunch,
} from "../src/lib/timesheet";
import { businessDate, formatTime, zonedTimeToUtc } from "../src/lib/time";

const prisma = new PrismaClient();
const results: { status: string; name: string; detail: string | null; severity: string }[] = [];

function check(condition: boolean, name: string, detail: string | null = "", severity = "high") {
  results.push({ status: condition ? "pass" : "fail", name, detail, severity });
  console.log(`  [${condition ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
}

function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;
}

function policy(overrides: Partial<TimesheetPolicyRules> = {}): TimesheetPolicyRules {
  return {
    id: "audit-policy",
    name: "Audit policy",
    dailyThresholdMinutes: 480,
    weeklyThresholdMinutes: 2400,
    multiplier: 1.5,
    roundingRule: "NEAREST_15",
    graceMinutes: 5,
    breakDeductionRule: "UNPAID_ONLY",
    overnightBusinessDateRule: "START_DATE",
    gapThresholdMinutes: 240,
    effectiveFrom: new Date("2020-01-01T00:00:00Z"),
    effectiveTo: null,
    ...overrides,
  };
}

async function clear() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: "Audit Service" } } });
  for (const org of orgs) await prisma.organization.delete({ where: { id: org.id } });
}

async function fixture() {
  const org = await prisma.organization.create({ data: { name: "Audit Service Org", timezone: "America/New_York" } });
  const user = await prisma.user.create({
    data: { organizationId: org.id, email: "audit.service@audit.test", passwordHash: hashPassword("Employee123!"), name: "Service Audit", role: "EMPLOYEE" },
  });
  const employee = await prisma.employee.create({
    data: { organizationId: org.id, userId: user.id, employeeCode: "SVC-1", firstName: "Service", lastName: "Audit", email: "audit.service@audit.test", displayTimezone: "America/New_York" },
  });
  return { org, user, employee };
}

async function main() {
  await clear();
  const { org, user, employee } = await fixture();

  console.log("\n=== duplicate prevention under concurrent writers ===");
  {
    const entityId = `audit-concurrent-${randomBytes(4).toString("hex")}`;
    const input = {
      organizationId: org.id,
      employeeId: employee.id,
      type: "SWAP_UPDATE",
      title: "Concurrent event",
      body: "Same event, twenty writers",
      relatedEntityType: "SWAP",
      relatedEntityId: entityId,
      version: "requested",
    };
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () => createNotification(prisma, input)),
    );
    const created = outcomes.filter((row) => row.created).length;
    const rows = await prisma.notification.count({ where: { relatedEntityId: entityId } });
    const keys = await prisma.notificationDedupKey.count({ where: { relatedEntityId: entityId } });
    check(created === 1 && rows === 1 && keys === 1, "20 simultaneous identical notifications produce exactly one row", `created ${created}, notification rows ${rows}, dedupe keys ${keys}`, "critical");

    const secondVersion = await createNotification(prisma, { ...input, version: "approved" });
    check(secondVersion.created, "a changed event version creates a new notification", null, "medium");
  }

  console.log("\n=== preferences ===");
  {
    await setNotificationPreference({ user: { id: user.id }, employee: employee } as never, "ANNOUNCEMENT", false);
    const optional = await createNotification(prisma, {
      organizationId: org.id,
      employeeId: employee.id,
      type: "ANNOUNCEMENT",
      title: "Optional",
      body: "Should be suppressed",
      relatedEntityId: `audit-pref-${Date.now()}`,
    });
    check(!optional.created && optional.reason === "preference", "a disabled optional type is not created", optional.created ? "created" : optional.reason, "high");
    const critical = await createNotification(prisma, {
      organizationId: org.id,
      employeeId: employee.id,
      type: "TIMESHEET_APPROVED",
      title: "Critical",
      body: "Must always be delivered",
      relatedEntityId: `audit-pref-critical-${Date.now()}`,
    });
    check(critical.created, "a critical type ignores the preference and is created", null, "high");
  }

  console.log("\n=== retry policy ===");
  {
    const started = new Date("2026-12-10T12:00:00Z");
    const first = nextDeliveryState(0, { ok: false }, started);
    const delays = RETRY_BACKOFF_SECONDS;
    check(
      first.status === "PENDING" &&
        first.nextAttemptAt?.getTime() === started.getTime() + delays[0] * 1000 &&
        first.attempts === 1,
      "first failure schedules a retry after one minute", `${first.status}, +${(first.nextAttemptAt!.getTime() - started.getTime()) / 1000}s`, "high",
    );
    const last = nextDeliveryState(MAX_DELIVERY_ATTEMPTS - 1, { ok: false }, started);
    check(last.status === "FAILED" && last.nextAttemptAt === null && last.attempts === MAX_DELIVERY_ATTEMPTS, "the final allowed attempt marks the row FAILED and stops retrying", `${last.status} after ${last.attempts}`, "high");
    const success = nextDeliveryState(3, { ok: true }, started);
    check(success.status === "DELIVERED" && success.nextAttemptAt === null, "a successful retry clears the schedule and marks DELIVERED", null, "medium");
  }

  console.log("\n=== dedupe hash ===");
  {
    const a = dedupeVersionHash("SWAP_UPDATE", "entity-1", "requested");
    const b = dedupeVersionHash("SWAP_UPDATE", "entity-1", "requested");
    const c = dedupeVersionHash("SWAP_UPDATE", "entity-1", "approved");
    const d = dedupeVersionHash("SWAP_UPDATE", "entity-2", "requested");
    check(a === b && a !== c && a !== d && a.length === 40, "dedupe hash is stable per event and changes with version or entity", `len ${a.length}`, "medium");
  }

  console.log("\n=== overtime and rounding ===");
  {
    // Scheduled 09:00–21:00 in New York. Punches 09:07 and 21:07 fall inside a
    // 7-minute grace, so both snap to the schedule: 12 h worked, 30 m unpaid break.
    const scheduledStart = zonedTimeToUtc("2026-12-14", 9, 0, "America/New_York");
    const scheduledEnd = zonedTimeToUtc("2026-12-14", 21, 0, "America/New_York");
    const punch: TimesheetPunch = {
      id: "audit-punch",
      clockInAt: new Date(scheduledStart.getTime() + 7 * 60_000),
      clockOutAt: new Date(scheduledEnd.getTime() + 7 * 60_000),
      scheduledStartAt: scheduledStart,
      scheduledEndAt: scheduledEnd,
      scheduledBreakMinutes: 30,
      breaks: [{ startedAt: new Date(scheduledStart.getTime() + 4 * 3_600_000), endedAt: new Date(scheduledStart.getTime() + 4.5 * 3_600_000), paid: false }],
    };
    const days = calculateTimesheet({ punches: [punch], timezone: "America/New_York", policies: [policy({ graceMinutes: 7 })] });
    const day = days[0];
    check(
      day && day.workedMinutes === 690 && day.breakMinutesDeducted === 30 && day.regularMinutes === 480 && day.overtimeMinutes === 210,
      "12 h shift with a 30 m unpaid break and an 8 h threshold gives 8 h regular + 3.5 h overtime",
      day ? `worked ${day.workedMinutes}, break ${day.breakMinutesDeducted}, regular ${day.regularMinutes}, overtime ${day.overtimeMinutes}` : "no day",
      "critical",
    );

    const boundaryIn = roundPunch(new Date(scheduledStart.getTime() + 7 * 60_000), scheduledStart, "NEAREST_15", 7);
    const boundaryOut = roundPunch(new Date(scheduledStart.getTime() + 8 * 60_000), scheduledStart, "NEAREST_15", 7);
    check(
      boundaryIn.getTime() === scheduledStart.getTime() && boundaryOut.getTime() === scheduledStart.getTime() + 15 * 60_000,
      "grace is inclusive at the boundary and the next minute rounds to the next step",
      `+7min -> ${formatTime(boundaryIn, "UTC")}, +8min -> ${formatTime(boundaryOut, "UTC")}`,
      "high",
    );

    const rounded = roundInstant(new Date("2026-12-14T12:07:30Z"), "NEAREST_15");
    check(rounded.toISOString() === "2026-12-14T12:15:00.000Z", "half a rounding step rounds up", rounded.toISOString(), "medium");

    const noOvertime = calculateTimesheet({
      punches: [{ ...punch, clockOutAt: new Date(scheduledStart.getTime() + 7 * 3_600_000) }],
      timezone: "America/New_York",
      policies: [policy({ graceMinutes: 7 })],
    });
    check(
      noOvertime[0] && noOvertime[0].overtimeMinutes === 0 && noOvertime[0].regularMinutes === 390,
      "a short shift produces no overtime and no negative regular time",
      noOvertime[0] ? `regular ${noOvertime[0].regularMinutes}, overtime ${noOvertime[0].overtimeMinutes}` : "no day",
      "high",
    );
  }

  console.log("\n=== timezone and DST ===");
  {
    // 09:00 Pacific is 12:00 Eastern. The same instant must display correctly for
    // an employee whose display timezone differs from the location's.
    const pacificNine = zonedTimeToUtc("2026-12-15", 9, 0, "America/Los_Angeles");
    check(
      formatTime(pacificNine, "America/New_York") === "12:00 PM" &&
        businessDate(pacificNine, "America/Los_Angeles") === "2026-12-15" &&
        businessDate(pacificNine, "America/New_York") === "2026-12-15",
      "a Pacific 09:00 shift displays as 12:00 to an Eastern employee",
      formatTime(pacificNine, "America/New_York"),
      "high",
    );

    // Spring forward in New York: 01:30 EST to 03:30 EDT is one real hour.
    const beforeDst = zonedTimeToUtc("2027-03-14", 1, 30, "America/New_York");
    const afterDst = zonedTimeToUtc("2027-03-14", 3, 30, "America/New_York");
    const wallClockMinutes = (afterDst.getTime() - beforeDst.getTime()) / 60_000;
    check(wallClockMinutes === 60, "a shift crossing the spring-forward gap is one real hour, not two", `${wallClockMinutes} minutes`, "critical");

    // Fall back: 01:30 EDT to 02:30 EST is two real hours.
    const beforeFall = zonedTimeToUtc("2027-11-07", 1, 30, "America/New_York");
    const afterFall = zonedTimeToUtc("2027-11-07", 2, 30, "America/New_York");
    check((afterFall.getTime() - beforeFall.getTime()) / 60_000 === 120, "a shift crossing the fall-back hour is two real hours", `${(afterFall.getTime() - beforeFall.getTime()) / 60_000} minutes`, "critical");

    const overnight = zonedTimeToUtc("2026-12-16", 22, 0, "America/New_York");
    const overnightEnd = zonedTimeToUtc("2026-12-17", 6, 0, "America/New_York");
    check(businessDate(overnight, "America/New_York") === "2026-12-16" && businessDate(overnightEnd, "America/New_York") === "2026-12-17", "an overnight shift keeps distinct business dates", null, "medium");
  }

  const summary = {
    total: results.length,
    pass: results.filter((row) => row.status === "pass").length,
    fail: results.filter((row) => row.status === "fail").length,
    critical: results.filter((row) => row.status === "fail" && row.severity === "critical").length,
    results,
  };
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync("audit-results", { recursive: true });
  writeFileSync("audit-results/service.json", JSON.stringify(summary, null, 2));
  console.log(`\n${JSON.stringify({ total: summary.total, pass: summary.pass, fail: summary.fail })}`);
  for (const row of results.filter((entry) => entry.status === "fail")) {
    console.log(` - [${row.severity}] ${row.name}: ${row.detail}`);
  }
  await clear();
  await prisma.$disconnect();
  process.exitCode = summary.critical > 0 ? 1 : 0;
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exitCode = 2;
});
