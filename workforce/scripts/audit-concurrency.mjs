/*
 * Phase 15 audit — concurrency, duplicate prevention and one API-level journey.
 * Derives expectations from the phase requirements (no double decisions, no
 * double bookings, dedupe under concurrent triggering), not from app tests.
 *
 * Run: node scripts/audit-concurrency.mjs   (needs seeded DB + running server)
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const envText = readFileSync(new URL("../.env", import.meta.url), "utf8");
for (const line of envText.split("\n")) {
  const match = /^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/.exec(line);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
}

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3001";
const prisma = new PrismaClient();
const PASSWORD = "Employee123!";
const results = [];

function check(condition, name, detail, severity = "high") {
  results.push({ status: condition ? "pass" : "fail", name, detail, severity });
  console.log(`  [${condition ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
  return Boolean(condition);
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;
}

async function request(method, path, { cookie, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, text, json };
}

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const match = /wf_session=([^;]+)/.exec(response.headers.get("set-cookie") ?? "");
  return match ? `wf_session=${match[1]}` : null;
}

async function clearTenant() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: "Audit Concurrency" } } });
  for (const org of orgs) await prisma.organization.delete({ where: { id: org.id } });
}

async function buildFixture() {
  const org = await prisma.organization.create({ data: { name: "Audit Concurrency Org", timezone: "America/New_York" } });
  const location = await prisma.location.create({ data: { organizationId: org.id, name: "CC Location", timezone: "America/New_York" } });
  const department = await prisma.department.create({ data: { organizationId: org.id, name: "CC Dept" } });
  const position = await prisma.position.create({ data: { organizationId: org.id, name: "CC Role" } });
  await prisma.schedulingPolicy.create({ data: { organizationId: org.id, minimumRestMinutes: 0, maxWeeklyMinutes: 0 } });
  await prisma.attendancePolicy.create({ data: { organizationId: org.id, earlyClockInMinutes: 60 } });
  const breakType = await prisma.breakType.create({ data: { organizationId: org.id, name: "CC Break", paid: false } });
  const timeOffType = await prisma.timeOffType.create({ data: { organizationId: org.id, name: "CC Leave" } });
  const now = new Date();
  const schedule = await prisma.schedule.create({
    data: { organizationId: org.id, locationId: location.id, weekStart: new Date(now.toISOString().slice(0, 10)), status: "PUBLISHED", publishedAt: now },
  });

  async function person(code, role, email) {
    const user = await prisma.user.create({
      data: { organizationId: org.id, email, passwordHash: hashPassword(PASSWORD), name: `${code} Audit`, role },
    });
    const employee = await prisma.employee.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        employeeCode: code,
        firstName: code,
        lastName: "Audit",
        email,
        status: "ACTIVE",
        primaryLocationId: location.id,
        departmentId: department.id,
        positionId: position.id,
        displayTimezone: "America/New_York",
      },
    });
    await prisma.employeeLocation.create({ data: { employeeId: employee.id, locationId: location.id, isPrimary: true } });
    await prisma.availability.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ employeeId: employee.id, dayOfWeek, isAvailable: true, startMinute: 0, endMinute: 1440 })),
    });
    return { user, employee };
  }

  const manager = await person("CC-MGR", "MANAGER", "audit.cc.manager@audit.test");
  const worker = await person("CC-EMP1", "EMPLOYEE", "audit.cc.worker1@audit.test");
  const other = await person("CC-EMP2", "EMPLOYEE", "audit.cc.worker2@audit.test");

  async function shift(employee, startOffsetMs, endOffsetMs) {
    const startAt = new Date(now.getTime() + startOffsetMs);
    const endAt = new Date(now.getTime() + endOffsetMs);
    return prisma.shift.create({
      data: {
        organizationId: org.id,
        scheduleId: schedule.id,
        employeeId: employee.id,
        locationId: location.id,
        departmentId: department.id,
        positionId: position.id,
        businessDate: startAt.toISOString().slice(0, 10),
        timezone: "America/New_York",
        startAt,
        endAt,
        breakMinutes: 0,
        status: "SCHEDULED",
        publishedAt: now,
      },
    });
  }

  const clockShift = await shift(worker.employee, -5 * 60_000, 5 * 3600_000);
  const swapShift = await shift(worker.employee, 72 * 3600_000, 80 * 3600_000);
  const approveShift = await shift(worker.employee, 96 * 3600_000, 104 * 3600_000);
  const exchangeShift = await shift(other.employee, 120 * 3600_000, 128 * 3600_000);

  const policy = await prisma.overtimePolicy.create({
    data: { organizationId: org.id, name: "CC Policy", dailyThresholdMinutes: 480, effectiveFrom: new Date("2020-01-01T00:00:00Z") },
  });
  const payPeriod = await prisma.payPeriod.create({
    data: { organizationId: org.id, startDate: "2026-12-01", endDate: "2026-12-31", status: "OPEN" },
  });

  async function timesheetRow(businessDate, hourFrom, hourTo) {
    const attendance = await prisma.attendanceRecord.create({
      data: {
        organizationId: org.id,
        employeeId: worker.employee.id,
        locationId: location.id,
        businessDate,
        timezone: "America/New_York",
        clockInAt: new Date(`${businessDate}T${hourFrom}:00Z`),
        clockOutAt: new Date(`${businessDate}T${hourTo}:00Z`),
      },
    });
    return prisma.timesheetEntry.create({
      data: {
        organizationId: org.id,
        employeeId: worker.employee.id,
        payPeriodId: payPeriod.id,
        businessDate,
        sourceAttendanceIds: [attendance.id],
        regularMinutes: 360,
        status: "PENDING_REVIEW",
        policyId: policy.id,
      },
    });
  }

  return {
    org, location, department, position, breakType, timeOffType, schedule, policy, payPeriod,
    manager, worker, other, clockShift, swapShift, approveShift, exchangeShift, timesheetRow,
  };
}

async function main() {
  await clearTenant();
  const fixture = await buildFixture();
  const managerCookie = await login("audit.cc.manager@audit.test");
  const workerCookie = await login("audit.cc.worker1@audit.test");
  const otherCookie = await login("audit.cc.worker2@audit.test");
  const alexCookie = await login("alex.rivera@rea-demo.test");
  const mayaCookie = await login("maya.chen@rea-demo.test");
  if (!managerCookie || !workerCookie || !otherCookie) throw new Error("fixture login failed");

  /* ── Duplicate clock-in ─────────────────────────────────────────────── */
  console.log("\n=== duplicate clock-in ===");
  {
    const responses = await Promise.all([
      request("POST", "/api/attendance/clock-in", { cookie: workerCookie, body: { shiftId: fixture.clockShift.id } }),
      request("POST", "/api/attendance/clock-in", { cookie: workerCookie, body: { shiftId: fixture.clockShift.id } }),
    ]);
    const created = responses.filter((row) => row.status === 201).length;
    const count = await prisma.attendanceRecord.count({ where: { shiftId: fixture.clockShift.id } });
    check(
      created === 1 && count === 1,
      "two simultaneous clock-ins for one shift create exactly one record",
      `statuses ${responses.map((row) => row.status).join("/")}, rows ${count}`,
      "critical",
    );
  }

  /* ── Duplicate break start ──────────────────────────────────────────── */
  console.log("\n=== duplicate break start ===");
  {
    const responses = await Promise.all([
      request("POST", "/api/attendance/breaks/start", { cookie: workerCookie, body: { breakTypeId: fixture.breakType.id } }),
      request("POST", "/api/attendance/breaks/start", { cookie: workerCookie, body: { breakTypeId: fixture.breakType.id } }),
    ]);
    const open = await prisma.attendanceBreak.count({ where: { attendance: { shiftId: fixture.clockShift.id }, endedAt: null } });
    const created = responses.filter((row) => row.status === 201).length;
    check(created === 1 && open === 1, "two simultaneous break starts create exactly one active break", `statuses ${responses.map((row) => row.status).join("/")}, open ${open}`, "high");
    await request("POST", "/api/attendance/breaks/end", { cookie: workerCookie });
  }

  /* ── Open give-away claimed twice ───────────────────────────────────── */
  console.log("\n=== swap claim race ===");
  let acceptedSwapId = null;
  {
    const offer = await request("POST", "/api/swaps", { cookie: workerCookie, body: { shiftId: fixture.swapShift.id, requestType: "GIVE_AWAY" } });
    check(offer.status === 201, "open give-away is created", `status ${offer.status} ${offer.text.slice(0, 120)}`, "high");
    const id = offer.json?.data?.id;
    const responses = await Promise.all([
      request("POST", `/api/swaps/${id}/respond`, { cookie: otherCookie, body: { action: "accept" } }),
      request("POST", `/api/swaps/${id}/respond`, { cookie: workerCookie, body: { action: "accept" } }),
    ]);
    const winners = responses.filter((row) => row.status === 200);
    const row = await prisma.shiftSwapRequest.findUnique({ where: { id } });
    check(
      winners.length === 1 && row?.status === "ACCEPTED" && Boolean(row?.replacementEmployeeId),
      "only one employee can claim an open offer under a simultaneous claim",
      `statuses ${responses.map((entry) => entry.status).join("/")}, db status ${row?.status}`,
      "critical",
    );
    acceptedSwapId = id;
  }

  /* ── Two swap requests for one shift at the same instant ───────────── */
  console.log("\n=== duplicate swap request race ===");
  {
    const raceShift = await prisma.shift.create({
      data: {
        organizationId: fixture.org.id,
        scheduleId: fixture.schedule.id,
        employeeId: fixture.worker.employee.id,
        locationId: fixture.location.id,
        businessDate: new Date(Date.now() + 168 * 3600_000).toISOString().slice(0, 10),
        timezone: "America/New_York",
        startAt: new Date(Date.now() + 168 * 3600_000),
        endAt: new Date(Date.now() + 176 * 3600_000),
        publishedAt: new Date(),
        status: "SCHEDULED",
      },
    });
    const responses = await Promise.all([
      request("POST", "/api/swaps", { cookie: workerCookie, body: { shiftId: raceShift.id, requestType: "GIVE_AWAY" } }),
      request("POST", "/api/swaps", { cookie: workerCookie, body: { shiftId: raceShift.id, requestType: "GIVE_AWAY" } }),
    ]);
    const open = await prisma.shiftSwapRequest.count({ where: { shiftId: raceShift.id, status: { in: ["PENDING", "ACCEPTED"] } } });
    const accepted = responses.filter((row) => row.status === 201).length;
    check(
      accepted === 1 && open === 1,
      "two simultaneous swap requests for one shift create only one open request",
      `statuses ${responses.map((row) => row.status).join("/")}, open requests ${open}`,
      "high",
    );
  }

  /* ── Swap against a shift cancelled after the request was made ─────── */
  console.log("\n=== swap on a cancelled shift ===");
  {
    const cancelledShift = await prisma.shift.create({
      data: {
        organizationId: fixture.org.id,
        scheduleId: fixture.schedule.id,
        employeeId: fixture.worker.employee.id,
        locationId: fixture.location.id,
        businessDate: new Date(Date.now() + 192 * 3600_000).toISOString().slice(0, 10),
        timezone: "America/New_York",
        startAt: new Date(Date.now() + 192 * 3600_000),
        endAt: new Date(Date.now() + 200 * 3600_000),
        publishedAt: new Date(),
        status: "SCHEDULED",
      },
    });
    const offer = await request("POST", "/api/swaps", { cookie: workerCookie, body: { shiftId: cancelledShift.id, requestType: "GIVE_AWAY" } });
    await prisma.shift.update({ where: { id: cancelledShift.id }, data: { status: "CANCELLED" } });
    const claim = await request("POST", `/api/swaps/${offer.json?.data?.id}/respond`, { cookie: otherCookie, body: { action: "accept" } });
    const row = await prisma.shiftSwapRequest.findUnique({ where: { id: offer.json?.data?.id } });
    check(
      [404, 409].includes(claim.status) && row?.status === "PENDING",
      "a request against a shift cancelled afterwards is rejected, not left approved",
      `status ${claim.status}, request ${row?.status}`, 
      "high",
    );
    await prisma.shiftSwapRequest.deleteMany({ where: { shiftId: cancelledShift.id } });
  }

  /* ── Double approval of one swap ────────────────────────────────────── */
  console.log("\n=== swap double approval ===");
  {
    const responses = await Promise.all([
      request("POST", `/api/manage/swaps/${acceptedSwapId}/review`, { cookie: managerCookie, body: { action: "approve" } }),
      request("POST", `/api/manage/swaps/${acceptedSwapId}/review`, { cookie: alexCookie, body: { action: "approve" } }),
    ]);
    const winners = responses.filter((row) => row.status === 200);
    const shiftNow = await prisma.shift.findUnique({ where: { id: fixture.swapShift.id } });
    const history = await prisma.shiftAssignmentHistory.count({ where: { swapRequestId: acceptedSwapId } });
    check(
      winners.length === 1 && history === 1,
      "two managers approving the same swap at once apply the reassignment once",
      `statuses ${responses.map((entry) => entry.status).join("/")}, history rows ${history}, owner ${shiftNow?.employeeId === fixture.other.employee.id ? "replacement" : shiftNow?.employeeId === fixture.worker.employee.id ? "requester" : "unknown"}`,
      "critical",
    );
  }

  /* ── Concurrent approve and reject of one time-off request ──────────── */
  console.log("\n=== time-off double decision ===");
  {
    const submitted = await request("POST", "/api/time-off", {
      cookie: otherCookie,
      body: { typeId: fixture.timeOffType.id, startDate: "2027-02-01", endDate: "2027-02-02", note: "audit double decision" },
    });
    const id = submitted.json?.data?.id;
    check(submitted.status === 201, "time-off request is created for the double-decision test", `status ${submitted.status}`, "medium");
    const responses = await Promise.all([
      request("POST", `/api/manage/time-off/${id}/review`, { cookie: managerCookie, body: { action: "approve" } }),
      request("POST", `/api/manage/time-off/${id}/review`, { cookie: managerCookie, body: { action: "reject", note: "audit reject" } }),
    ]);
    const winners = responses.filter((row) => row.status === 200);
    const row = await prisma.timeOffRequest.findUnique({ where: { id }, include: { events: true } });
    const decisions = row?.events.filter((event) => event.action === "APPROVED" || event.action === "REJECTED") ?? [];
    check(
      winners.length === 1 && decisions.length === 1,
      "simultaneous approve and reject of one time-off request resolve it once",
      `statuses ${responses.map((entry) => entry.status).join("/")}, final ${row?.status}, decision events ${decisions.length}`,
      "high",
    );
  }

  /* ── Concurrent double approval of one timesheet ────────────────────── */
  console.log("\n=== timesheet double approval ===");
  {
    const entry = await fixture.timesheetRow("2026-12-08", "13", "19");
    const responses = await Promise.all([
      request("POST", `/api/manage/timesheets/${entry.id}/approve`, { cookie: managerCookie }),
      request("POST", `/api/manage/timesheets/${entry.id}/approve`, { cookie: managerCookie }),
    ]);
    const winners = responses.filter((row) => row.status === 200);
    const auditRows = await prisma.timesheetAuditLog.count({ where: { timesheetEntryId: entry.id, action: "APPROVED" } });
    check(winners.length === 1 && auditRows === 1, "two simultaneous approvals of one timesheet approve it once", `statuses ${responses.map((row) => row.status).join("/")}, APPROVED audit rows ${auditRows}`, "high");
  }

  /* ── Concurrent approve and reject of one timesheet ─────────────────── */
  console.log("\n=== timesheet approve vs reject ===");
  {
    const entry = await fixture.timesheetRow("2026-12-09", "13", "19");
    const responses = await Promise.all([
      request("POST", `/api/manage/timesheets/${entry.id}/approve`, { cookie: managerCookie }),
      request("POST", `/api/manage/timesheets/${entry.id}/reject`, { cookie: managerCookie, body: { reason: "audit concurrent reject" } }),
    ]);
    const row = await prisma.timesheetEntry.findUnique({ where: { id: entry.id } });
    const winners = responses.filter((response) => response.status === 200);
    const consistent = winners.every((response) => response.json?.data?.status === row?.status);
    check(
      winners.length === 1 && consistent,
      "approve and reject at the same time cannot both succeed",
      `statuses ${responses.map((entryResponse) => entryResponse.status).join("/")}, final ${row?.status}`,
      "critical",
    );
  }

  /* ── Concurrent recalculation ───────────────────────────────────────── */
  console.log("\n=== timesheet recalculation race ===");
  {
    const before = await prisma.timesheetEntry.findMany({ where: { payPeriodId: fixture.payPeriod.id } });
    const responses = await Promise.all([
      request("POST", "/api/manage/timesheets/recalculate", { cookie: managerCookie, body: { payPeriodId: fixture.payPeriod.id } }),
      request("POST", "/api/manage/timesheets/recalculate", { cookie: managerCookie, body: { payPeriodId: fixture.payPeriod.id } }),
    ]);
    const after = await prisma.timesheetEntry.findMany({ where: { payPeriodId: fixture.payPeriod.id } });
    const hours = after.reduce((sum, row) => sum + row.regularMinutes + row.overtimeMinutes, 0);
    const errors = responses.filter((row) => row.status >= 500).length;
    const keys = after.map((row) => `${row.employeeId}:${row.businessDate}`);
    const duplicateKeys = keys.filter((key, index) => keys.indexOf(key) !== index);
    check(
      responses.every((row) => row.status === 200) && errors === 0 && duplicateKeys.length === 0,
      "two simultaneous recalculations both succeed without doubling or duplicating hours",
      `statuses ${responses.map((row) => row.status).join("/")}, rows ${before.length} -> ${after.length}, duplicate employee-days ${duplicateKeys.length}, total minutes ${hours}`,
      "high",
    );
  }

  /* ── End-to-end journey (API level) ─────────────────────────────────── */
  console.log("\n=== end-to-end journey ===");
  {
    const shiftForJourney = await prisma.shift.create({
      data: {
        organizationId: fixture.org.id,
        scheduleId: fixture.schedule.id,
        employeeId: fixture.other.employee.id,
        locationId: fixture.location.id,
        businessDate: new Date(Date.now() + 144 * 3600_000).toISOString().slice(0, 10),
        timezone: "America/New_York",
        startAt: new Date(Date.now() + 144 * 3600_000),
        endAt: new Date(Date.now() + 152 * 3600_000),
        publishedAt: new Date(),
        status: "SCHEDULED",
      },
    });
    const offer = await request("POST", "/api/swaps", { cookie: otherCookie, body: { shiftId: shiftForJourney.id, requestType: "GIVE_AWAY" } });
    const offerId = offer.json?.data?.id;
    const claim = await request("POST", `/api/swaps/${offerId}/respond`, { cookie: workerCookie, body: { action: "accept" } });
    const approve = await request("POST", `/api/manage/swaps/${offerId}/review`, { cookie: managerCookie, body: { action: "approve" } });
    const shiftRow = await prisma.shift.findUnique({ where: { id: shiftForJourney.id } });
    const requesterNotifications = await request("GET", "/api/notifications?page=1", { cookie: otherCookie });
    const schedule = await request("GET", "/app/schedule", { cookie: workerCookie });
    check(
      offer.status === 201 && claim.status === 200 && approve.status === 200 && shiftRow?.employeeId === fixture.worker.employee.id && schedule.status === 200,
      "journey: employee offers shift -> colleague claims -> manager approves -> schedule changes",
      `offer ${offer.status}, claim ${claim.status}, approve ${approve.status}, new owner ${shiftRow?.employeeId === fixture.worker.employee.id ? "claimant" : "unchanged"}`,
      "critical",
    );
    check(
      JSON.stringify(requesterNotifications.json ?? {}).includes("Shift swap approved"),
      "journey: the employee receives an in-app notification for the approved swap",
      `notifications status ${requesterNotifications.status}`,
      "high",
    );

    const leave = await request("POST", "/api/time-off", { cookie: workerCookie, body: { typeId: fixture.timeOffType.id, startDate: "2027-04-01", endDate: "2027-04-02" } });
    const decision = await request("POST", `/api/manage/time-off/${leave.json?.data?.id}/review`, { cookie: managerCookie, body: { action: "approve", note: "journey" } });
    const workerNotifications = await request("GET", "/api/notifications?page=1", { cookie: workerCookie });
    check(
      leave.status === 201 && decision.status === 200 && JSON.stringify(workerNotifications.json ?? {}).includes("Time off approved"),
      "journey: employee requests leave -> manager approves -> employee is notified",
      `leave ${leave.status}, review ${decision.status}`,
      "high",
    );

    // Cross-tenant manager must not see this journey's swap.
    const foreign = await request("GET", `/api/manage/swaps/${offerId}`, { cookie: alexCookie });
    check(foreign.status === 404, "journey resources stay invisible to another tenant's manager", `status ${foreign.status}`, "critical");
  }

  /* ── Summary ────────────────────────────────────────────────────────── */
  const summary = {
    total: results.length,
    pass: results.filter((row) => row.status === "pass").length,
    fail: results.filter((row) => row.status === "fail").length,
    critical: results.filter((row) => row.status === "fail" && row.severity === "critical").length,
  };
  mkdirSync(new URL("../audit-results", import.meta.url), { recursive: true });
  writeFileSync(new URL("../audit-results/concurrency.json", import.meta.url), JSON.stringify({ summary, results }, null, 2));
  console.log(`\n${JSON.stringify(summary)}`);
  for (const row of results.filter((entry) => entry.status === "fail")) {
    console.log(` - [${row.severity}] ${row.name}: ${row.detail}`);
  }
  await clearTenant();
  await prisma.$disconnect();
  process.exitCode = summary.critical > 0 ? 1 : 0;
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exitCode = 2;
});
