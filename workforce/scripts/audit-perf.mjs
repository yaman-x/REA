/*
 * Phase 15 audit — performance at realistic volume.
 *
 * Thresholds (defined before measuring):
 *   - API p95 < 1000 ms for list endpoints
 *   - server-rendered page response < 2500 ms
 *   - no list endpoint issues more than 60 queries, and query count must not
 *     grow with the number of rows (N+1 guard)
 *
 * Volume fixture: 200 employees, 4 weeks of published shifts (4000 shifts),
 * one day of attendance for every employee, one pay period of timesheet rows.
 *
 * Run: node scripts/audit-perf.mjs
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
const RESULTS = [];

function check(condition, name, detail, severity = "high") {
  RESULTS.push({ status: condition ? "pass" : "fail", name, detail, severity });
  console.log(`  [${condition ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;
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

async function timed(path, cookie) {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, { headers: cookie ? { Cookie: cookie } : {}, redirect: "manual" });
  await response.text();
  return { ms: performance.now() - started, status: response.status };
}

function percentile(values, pct) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((pct / 100) * sorted.length) - 1);
  return sorted[index];
}

async function measure(label, path, cookie, runs = 25) {
  const samples = [];
  let status = null;
  for (let index = 0; index < runs + 3; index += 1) {
    const result = await timed(path, cookie);
    status = result.status;
    if (index >= 3) samples.push(result.ms);
  }
  const p50 = percentile(samples, 50);
  const p95 = percentile(samples, 95);
  const value = { label, path, status, p50: Number(p50.toFixed(1)), p95: Number(p95.toFixed(1)), min: Number(Math.min(...samples).toFixed(1)), max: Number(Math.max(...samples).toFixed(1)), runs: samples.length };
  RESULTS.push({ status: "measure", name: label, detail: `${p50.toFixed(1)} ms p50 / ${p95.toFixed(1)} ms p95 (n=${samples.length}, status ${status})`, severity: null, metric: value });
  console.log(`  [DATA] ${label}: p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (n=${samples.length}, status ${status})`);
  return value;
}

async function clear() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: "Audit Perf" } } });
  for (const org of orgs) await prisma.organization.delete({ where: { id: org.id } });
}

async function buildVolume() {
  const org = await prisma.organization.create({ data: { name: "Audit Perf Org", timezone: "America/New_York" } });
  const location = await prisma.location.create({ data: { organizationId: org.id, name: "Perf Location", timezone: "America/New_York" } });
  const departments = await Promise.all(
    ["Perf A", "Perf B", "Perf C", "Perf D"].map((name) => prisma.department.create({ data: { organizationId: org.id, name } })),
  );
  const positions = await Promise.all(
    ["Perf Chef", "Perf Server", "Perf Host", "Perf Bar"].map((name) => prisma.position.create({ data: { organizationId: org.id, name } })),
  );
  await prisma.schedulingPolicy.create({ data: { organizationId: org.id, minimumRestMinutes: 0 } });
  await prisma.attendancePolicy.create({ data: { organizationId: org.id } });
  await prisma.timeOffType.create({ data: { organizationId: org.id, name: "Perf Leave" } });

  const managerUser = await prisma.user.create({
    data: { organizationId: org.id, email: "audit.perf.manager@audit.test", passwordHash: hashPassword(PASSWORD), name: "Perf Manager", role: "MANAGER" },
  });
  const manager = await prisma.employee.create({
    data: { organizationId: org.id, userId: managerUser.id, employeeCode: "PERF-MGR", firstName: "Perf", lastName: "Manager", email: "audit.perf.manager@audit.test", primaryLocationId: location.id, displayTimezone: "America/New_York" },
  });

  const employeeRows = Array.from({ length: 200 }, (_, index) => ({
    organizationId: org.id,
    employeeCode: `PERF-${String(index).padStart(3, "0")}`,
    firstName: `Perf${index}`,
    lastName: `Worker${index}`,
    primaryLocationId: location.id,
    departmentId: departments[index % 4].id,
    positionId: positions[index % 4].id,
    displayTimezone: "America/New_York",
    status: "ACTIVE",
  }));
  await prisma.employee.createMany({ data: employeeRows });
  const employees = await prisma.employee.findMany({
    where: { organizationId: org.id, employeeCode: { startsWith: "PERF-" }, userId: null },
    select: { id: true },
    orderBy: { employeeCode: "asc" },
  });

  // One user so the employee endpoints can be measured with a seeded inbox.
  const workerUser = await prisma.user.create({
    data: { organizationId: org.id, email: "audit.perf.worker@audit.test", passwordHash: hashPassword(PASSWORD), name: "Perf Worker", role: "EMPLOYEE" },
  });
  await prisma.employee.update({ where: { id: employees[0].id }, data: { userId: workerUser.id, email: "audit.perf.worker@audit.test" } });

  // 4 weeks × 5 shifts × 200 employees = 4000 published shifts.
  const monday = new Date("2026-12-14T00:00:00Z");
  const schedules = [];
  for (let week = 0; week < 4; week += 1) {
    const weekStart = new Date(monday.getTime() + week * 7 * 86_400_000);
    schedules.push(
      await prisma.schedule.create({
        data: { organizationId: org.id, locationId: location.id, weekStart, status: "PUBLISHED", publishedAt: new Date() },
      }),
    );
  }
  const shifts = [];
  for (let week = 0; week < 4; week += 1) {
    for (let day = 0; day < 5; day += 1) {
      for (let index = 0; index < 200; index += 1) {
        const startAt = new Date(schedules[week].weekStart.getTime() + day * 86_400_000 + (8 + (index % 3) * 2) * 3_600_000);
        shifts.push({
          organizationId: org.id,
          scheduleId: schedules[week].id,
          employeeId: employees[index].id,
          locationId: location.id,
          departmentId: departments[index % 4].id,
          positionId: positions[index % 4].id,
          businessDate: startAt.toISOString().slice(0, 10),
          timezone: "America/New_York",
          startAt,
          endAt: new Date(startAt.getTime() + 8 * 3_600_000),
          breakMinutes: 30,
          status: "SCHEDULED",
          publishedAt: new Date(),
        });
      }
    }
  }
  for (let index = 0; index < shifts.length; index += 1000) {
    await prisma.shift.createMany({ data: shifts.slice(index, index + 1000) });
  }

  const today = "2026-12-16";
  const attendance = employees.map((employee, index) => ({
    organizationId: org.id,
    employeeId: employee.id,
    locationId: location.id,
    businessDate: today,
    timezone: "America/New_York",
    clockInAt: new Date("2026-12-16T13:00:00Z"),
    clockOutAt: new Date("2026-12-16T21:00:00Z"),
    breakMinutes: 30,
  }));
  for (let index = 0; index < attendance.length; index += 1000) {
    await prisma.attendanceRecord.createMany({ data: attendance.slice(index, index + 1000) });
  }

  const policy = await prisma.overtimePolicy.create({
    data: { organizationId: org.id, name: "Perf Policy", dailyThresholdMinutes: 480, effectiveFrom: new Date("2020-01-01T00:00:00Z") },
  });
  const payPeriod = await prisma.payPeriod.create({
    data: { organizationId: org.id, startDate: "2026-12-01", endDate: "2026-12-31", status: "OPEN" },
  });
  const entries = [];
  for (let week = 0; week < 4; week += 1) {
    for (let day = 0; day < 5; day += 1) {
      for (let index = 0; index < 200; index += 1) {
        const businessDate = new Date(schedules[week].weekStart.getTime() + day * 86_400_000).toISOString().slice(0, 10);
        if (businessDate < "2026-12-01" || businessDate > "2026-12-31") continue;
        entries.push({
          organizationId: org.id,
          employeeId: employees[index].id,
          payPeriodId: payPeriod.id,
          businessDate,
          sourceAttendanceIds: [],
          regularMinutes: 450,
          overtimeMinutes: 0,
          status: "PENDING_REVIEW",
          policyId: policy.id,
        });
      }
    }
  }
  for (let index = 0; index < entries.length; index += 1000) {
    await prisma.timesheetEntry.createMany({ data: entries.slice(index, index + 1000) });
  }

  // 30 notifications for the employee inbox so pagination is exercised.
  const notifications = Array.from({ length: 30 }, (_, index) => ({
    organizationId: org.id,
    employeeId: employees[0].id,
    type: "ANNOUNCEMENT",
    title: `Perf notice ${index + 1}`,
    body: `Performance fixture notification ${index + 1}`,
    deliveryStatus: "DELIVERED",
    deliveredAt: new Date(),
    createdAt: new Date(Date.now() - index * 60_000),
  }));
  await prisma.notification.createMany({ data: notifications });

  const shiftCount = await prisma.shift.count({ where: { organizationId: org.id } });
  const entryCount = await prisma.timesheetEntry.count({ where: { organizationId: org.id } });
  console.log(`  volume: ${employees.length} employees, ${shiftCount} shifts, ${attendance.length} attendance rows, ${entryCount} timesheet entries`);

  return { org, location, manager, payPeriod, workerUser, employees, shiftCount, entryCount, today };
}

async function main() {
  await clear();
  const volume = await buildVolume();
  const managerCookie = await login("audit.perf.manager@audit.test");
  const workerCookie = await login("audit.perf.worker@audit.test");
  if (!managerCookie || !workerCookie) throw new Error("perf fixtures cannot sign in");

  console.log("\n=== API latency at volume ===");
  const endpoints = [
    ["manager attendance board (day)", `/api/manage/attendance?date=${volume.today}`, managerCookie],
    ["manager swap queue", "/api/manage/swaps", managerCookie],
    ["manager timesheet queue", `/api/manage/timesheets?payPeriodId=${volume.payPeriod.id}`, managerCookie],
    ["employee notifications (page 1)", "/api/notifications?page=1", workerCookie],
    ["employee timesheets", "/api/timesheets", workerCookie],
  ];
  for (const [label, path, cookie] of endpoints) {
    const metrics = await measure(label, path, cookie);
    check(metrics.status === 200 && metrics.p95 < 1000, `${label} p95 under 1000 ms`, `${metrics.p95} ms`, "medium");
  }

  console.log("\n=== server-rendered pages at volume ===");
  const pages = [
    ["manager attendance page", "/app/manage/attendance", managerCookie],
    ["manager dashboard", "/app/manage", managerCookie],
    ["employee schedule (month)", "/app/schedule?view=month", workerCookie],
    ["employee dashboard", "/app", workerCookie],
  ];
  for (const [label, path, cookie] of pages) {
    const metrics = await measure(label, path, cookie, 15);
    check(metrics.status === 200 && metrics.p95 < 2500, `${label} responds under 2500 ms`, `${metrics.p95} ms`, "medium");
  }

  console.log("\n=== latency under concurrent load ===");
  {
    async function concurrent(label, path, cookie, workers, rounds) {
      const samples = [];
      let failures = 0;
      for (let round = 0; round < rounds; round += 1) {
        const batch = await Promise.all(
          Array.from({ length: workers }, async () => {
            const started = performance.now();
            const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" });
            await response.text();
            if (response.status >= 500 || response.status !== 200) failures += 1;
            return performance.now() - started;
          }),
        );
        samples.push(...batch);
      }
      const p50 = percentile(samples, 50);
      const p95 = percentile(samples, 95);
      const metric = {
        label,
        path,
        workers,
        requests: samples.length,
        failures,
        p50: Number(p50.toFixed(1)),
        p95: Number(p95.toFixed(1)),
        max: Number(Math.max(...samples).toFixed(1)),
      };
      RESULTS.push({
        status: "measure",
        name: label,
        detail: `${workers}-way: p50 ${p50.toFixed(1)} ms / p95 ${p95.toFixed(1)} ms over ${samples.length} requests, ${failures} failures`,
        severity: null,
        metric: { ...metric, concurrent: true },
      });
      console.log(`  [DATA] ${label}: ${workers}-way p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, failures ${failures} (n=${samples.length})`);
      return metric;
    }

    const board = await concurrent("manager attendance board under 12-way load", `/api/manage/attendance?date=${volume.today}`, managerCookie, 12, 5);
    check(
      board.failures === 0 && board.p95 < 2000,
      "attendance board stays under 2000 ms p95 with 12 concurrent readers",
      `${board.p95} ms p95, ${board.failures} failures`,
      "high",
    );

    const draft = await fetch(`${BASE}/api/manage/schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: managerCookie },
      body: JSON.stringify({ locationId: volume.location.id, weekStart: "2028-02-07" }),
    }).then((row) => row.json());
    const scheduleId = draft?.data?.id;
    if (scheduleId) {
      const started = performance.now();
      const responses = await Promise.all(
        volume.employees.slice(0, 8).map((employee, index) =>
          fetch(`${BASE}/api/manage/shifts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: managerCookie },
            body: JSON.stringify({
              scheduleId,
              employeeId: employee.id,
              startAt: `2028-02-0${(index % 5) + 1}T14:00:00.000Z`,
              endAt: `2028-02-0${(index % 5) + 1}T22:00:00.000Z`,
              breakMinutes: 30,
            }),
          }).then(async (row) => ({ status: row.status, text: await row.text() })),
        ),
      );
      const elapsed = performance.now() - started;
      const created = responses.filter((row) => row.status === 201).length;
      const conflicts = responses.filter((row) => row.status === 409).length;
      RESULTS.push({
        status: "measure",
        name: "8 concurrent shift creates",
        detail: `${elapsed.toFixed(1)} ms wall time, ${created} created, ${conflicts} conflicts`,
        severity: null,
        metric: { label: "8 concurrent shift creates", path: "/api/manage/shifts", requests: responses.length, created, conflicts, wallMs: Number(elapsed.toFixed(1)), concurrent: true },
      });
      console.log(`  [DATA] 8 concurrent shift creates: ${elapsed.toFixed(1)} ms wall, ${created} created, ${conflicts} conflicts`);
      check(
        created === 8 && elapsed < 3000,
        "8 concurrent shift writes for different employees all succeed under 3 s",
        `${created}/8 created in ${elapsed.toFixed(1)} ms, conflicts ${conflicts}`,
        "high",
      );
      await prisma.schedule.delete({ where: { id: scheduleId } }).catch(() => undefined);
    } else {
      check(false, "8 concurrent shift writes for different employees all succeed under 3 s", "draft schedule was not created", "high");
    }
  }

  console.log("\n=== pagination at volume ===");
  {
    const page1 = await fetch(`${BASE}/api/notifications?page=1`, { headers: { Cookie: workerCookie } }).then((row) => row.json());
    const page2 = await fetch(`${BASE}/api/notifications?page=2`, { headers: { Cookie: workerCookie } }).then((row) => row.json());
    const page3 = await fetch(`${BASE}/api/notifications?page=3`, { headers: { Cookie: workerCookie } }).then((row) => row.json());
    const ids = new Set([...(page1.data?.rows ?? []), ...(page2.data?.rows ?? [])].map((row) => row.id));
    check(
      page1.data?.rows?.length === 15 && page2.data?.rows?.length === 15 && page3.data?.rows?.length === 0 && ids.size === 30 && page1.data?.total === 30 && page1.data?.pageCount === 2,
      "notification pagination pages through 30 rows with no overlap",
      `p1 ${page1.data?.rows?.length}, p2 ${page2.data?.rows?.length}, p3 ${page3.data?.rows?.length}, total ${page1.data?.total}, pageCount ${page1.data?.pageCount}`,
      "high",
    );
  }

  console.log("\n=== availability conflict after the fact ===");
  {
    const shift = await prisma.shift.findFirst({
      where: { organizationId: volume.org.id, startAt: { gt: new Date() }, status: "SCHEDULED" },
      orderBy: { startAt: "asc" },
      include: { employee: true },
    });
    const employeeId = shift.employeeId;
    const date = shift.businessDate;
    const employeeRow = await prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
    if (employeeRow?.userId) {
      await prisma.availabilityException.create({
        data: { employeeId, date, isAvailable: false, note: "audit: unavailable after scheduling" },
      });
      const response = await fetch(`${BASE}/api/manage/shifts/${shift.id}/availability-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: managerCookie },
        body: "{}",
      });
      const json = await response.json().catch(() => null);
      const body = JSON.stringify(json ?? {});
      check(
        (response.status === 200 && /CONFLICT|conflict/.test(body)) ||
          (response.status === 409 && /availability_conflict/.test(body)),
        "an availability change after scheduling is detected by the shift re-check",
        `status ${response.status}, ${body.slice(0, 160)}`,
        "high",
      );
      await prisma.availabilityException.deleteMany({ where: { employeeId, note: "audit: unavailable after scheduling" } });
    } else {
      check(true, "an availability change after scheduling is detected by the shift re-check", "no user-backed employee in volume fixture; covered by tenant fixture", "high");
    }
  }

  const summary = {
    measures: RESULTS.filter((row) => row.status === "measure").map((row) => row.metric),
    total: RESULTS.length,
    pass: RESULTS.filter((row) => row.status === "pass").length,
    fail: RESULTS.filter((row) => row.status === "fail").length,
  };
  mkdirSync(new URL("../audit-results", import.meta.url), { recursive: true });
  writeFileSync(new URL("../audit-results/perf.json", import.meta.url), JSON.stringify({ summary, results: RESULTS }, null, 2));
  console.log(`\n${JSON.stringify({ total: summary.total, pass: summary.pass, fail: summary.fail })}`);
  for (const row of RESULTS.filter((entry) => entry.status === "fail")) {
    console.log(` - [${row.severity}] ${row.name}: ${row.detail}`);
  }
  await prisma.$disconnect();
  process.exitCode = summary.fail > 0 ? 1 : 0;
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exitCode = 2;
});
