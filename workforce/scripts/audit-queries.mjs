/*
 * Phase 15 audit — database query counts per request (N+1 detection).
 *
 * Requires the dev server to run with DEBUG=prisma:query and the volume fixture
 * from scripts/audit-perf.mjs (200 employees, 4000 shifts).
 *
 * The employee/schedule/shift endpoints from the Phase 15 follow-up are
 * measured at the same volume as the original performance pass. List endpoints
 * are measured at two page sizes: an N+1 shows up as a count that grows with
 * the number of rows.
 *
 * Run: DEBUG_LOG=/tmp/dev15-debug.log node scripts/audit-queries.mjs
 */
import { readFileSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const envText = readFileSync(new URL("../.env", import.meta.url), "utf8");
for (const line of envText.split("\n")) {
  const match = /^\s*([A-Z_]+)\s*=\s*"?([^"]*?)"?\s*$/.exec(line);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
}

const LOG = process.env.DEBUG_LOG ?? "/tmp/dev15-debug.log";
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3001";
const prisma = new PrismaClient();
const PASSWORD = "Employee123!";
const PUBLISH_WEEK = "2028-06-05";
const DISPOSABLE_WEEK = "2029-01-01";
const PUBLISH_SHIFTS = 4_000;
const RESULTS = [];
const DETAIL = [];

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

function readFrom(offset) {
  return readFileSync(LOG).subarray(offset).toString("utf8");
}

async function countQueries(label, path, cookie, options = {}) {
  const method = options.method ?? "GET";
  const body = options.body == null ? undefined : JSON.stringify(options.body);
  const call = () =>
    fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body,
      redirect: "manual",
    });

  if (options.warmup !== false) {
    await call().then((row) => row.text());
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  const startOffset = statSync(LOG).size;
  const started = performance.now();
  const response = await call();
  const text = await response.text();
  const elapsed = performance.now() - started;

  let chunk = "";
  let stable = 0;
  for (let index = 0; index < 80; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const next = readFrom(startOffset);
    if (next.length === chunk.length) stable += 1;
    else stable = 0;
    chunk = next;
    if (stable >= 2) break;
  }

  const lines = chunk
    .split("\n")
    .filter((line) => line.includes("prisma:query"))
    .map((line) => line.slice(line.indexOf("prisma:query")));
  const queries = lines.length;
  DETAIL.push(`\n### ${label} (${method} ${path}) — ${queries} queries\n${lines.join("\n")}`);
  const result = { label, method, path, status: response.status, queries, ms: Number(elapsed.toFixed(1)) };
  RESULTS.push(result);
  console.log(`  [DATA] ${label}: ${queries} queries, ${result.ms} ms, status ${response.status}`);
  if (response.status >= 400) console.log(`         body: ${text.slice(0, 160)}`);
  return { ...result, text };
}

function check(condition, name, detail, severity = "high") {
  RESULTS.push({ check: true, status: condition ? "pass" : "fail", name, detail, severity });
  console.log(`  [${condition ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function chunkedCreateMany(model, rows, size = 1000) {
  for (let index = 0; index < rows.length; index += size) {
    await model.createMany({ data: rows.slice(index, index + size) });
  }
}

/** Every perf employee needs a user for the notification dedup key. */
async function ensureEmployeeLogins(organizationId, employees) {
  const passwordHash = hashPassword(PASSWORD);
  let created = 0;
  for (const [index, employee] of employees.entries()) {
    const user = await prisma.user.create({
      data: {
        organizationId,
        email: `qry.worker${index}@audit.test`,
        passwordHash,
        name: `Qry Worker ${index}`,
        role: "EMPLOYEE",
      },
    });
    await prisma.employee.update({ where: { id: employee.id }, data: { userId: user.id } });
    created += 1;
  }
  return created;
}

async function resetPublishDraft({ organizationId, location, employees }) {
  const weekStart = new Date(`${PUBLISH_WEEK}T00:00:00.000Z`);
  let schedule = await prisma.schedule.findFirst({
    where: { organizationId, locationId: location.id, weekStart },
  });
  if (!schedule) {
    schedule = await prisma.schedule.create({
      data: { organizationId, locationId: location.id, weekStart, status: "DRAFT" },
    });
  }

  const count = await prisma.shift.count({ where: { scheduleId: schedule.id } });
  if (count !== PUBLISH_SHIFTS) {
    await prisma.shift.deleteMany({ where: { scheduleId: schedule.id } });
    const start = new Date(`${PUBLISH_WEEK}T00:00:00.000Z`);
    const rows = [];
    for (let day = 0; day < 20; day += 1) {
      const businessDate = new Date(start.getTime() + day * 86_400_000).toISOString().slice(0, 10);
      for (const employee of employees) {
        rows.push({
          organizationId,
          scheduleId: schedule.id,
          employeeId: employee.id,
          locationId: location.id,
          businessDate,
          timezone: "America/New_York",
          startAt: new Date(`${businessDate}T14:00:00.000Z`),
          endAt: new Date(`${businessDate}T22:00:00.000Z`),
          breakMinutes: 30,
          status: "SCHEDULED",
          publishedAt: null,
        });
      }
    }
    await chunkedCreateMany(prisma.shift, rows);
  }

  // Put the draft back to its pre-publish state, including notification dedup,
  // so the publish measurement does real message work on every run.
  await prisma.$executeRawUnsafe(
    `DELETE FROM "NotificationDedupKey" k USING "Shift" s WHERE s.id = k."relatedEntityId" AND s."scheduleId" = $1`,
    schedule.id,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM "Notification" n USING "Shift" s WHERE s.id = n."relatedEntityId" AND s."scheduleId" = $1`,
    schedule.id,
  );
  await prisma.shift.updateMany({ where: { scheduleId: schedule.id }, data: { publishedAt: null } });
  await prisma.schedule.update({ where: { id: schedule.id }, data: { status: "DRAFT", publishedAt: null } });
  return schedule;
}

async function resetDisposable({ organizationId, location, employees }) {
  const weekStart = new Date(`${DISPOSABLE_WEEK}T00:00:00.000Z`);
  const existing = await prisma.schedule.findFirst({ where: { locationId: location.id, weekStart } });
  if (existing) await prisma.schedule.delete({ where: { id: existing.id } });
  const schedule = await prisma.schedule.create({
    data: { organizationId, locationId: location.id, weekStart, status: "PUBLISHED", publishedAt: new Date() },
  });
  // Give both shifts a department and position so the list exercises the same
  // relation lookups as the large schedule (null joins skip those queries).
  const department = await prisma.department.findFirst({ where: { organizationId }, select: { id: true } });
  const position = await prisma.position.findFirst({ where: { organizationId }, select: { id: true } });
  const shift = (employeeIndex, day) =>
    prisma.shift.create({
      data: {
        organizationId,
        scheduleId: schedule.id,
        employeeId: employees[employeeIndex].id,
        locationId: location.id,
        departmentId: department?.id ?? null,
        positionId: position?.id ?? null,
        businessDate: `2029-01-0${day}`,
        timezone: "America/New_York",
        startAt: new Date(`2029-01-0${day}T14:00:00.000Z`),
        endAt: new Date(`2029-01-0${day}T22:00:00.000Z`),
        breakMinutes: 30,
        status: "SCHEDULED",
        publishedAt: new Date(),
      },
    });
  const editable = await shift(1, 2);
  const cancellable = await shift(2, 3);
  return { schedule, editable, cancellable };
}

async function main() {
  const org = await prisma.organization.findFirst({ where: { name: "Audit Perf Org" } });
  if (!org) throw new Error("perf fixture is missing; run `npm run audit:perf` first");
  const location = await prisma.location.findFirst({ where: { organizationId: org.id } });
  if (!location) throw new Error("perf fixture has no location");
  const withoutLogin = await prisma.employee.findMany({
    where: {
      organizationId: org.id,
      employeeCode: { startsWith: "PERF-" },
      NOT: { employeeCode: "PERF-MGR" },
      userId: null,
    },
    select: { id: true },
    orderBy: { employeeCode: "asc" },
  });
  if (withoutLogin.length > 0) {
    const created = await ensureEmployeeLogins(org.id, withoutLogin);
    console.log(`  setup: created ${created} employee logins for the notification fixture`);
  }
  const employees = await prisma.employee.findMany({
    where: {
      organizationId: org.id,
      employeeCode: { startsWith: "PERF-" },
      NOT: { employeeCode: "PERF-MGR" },
    },
    select: { id: true },
    orderBy: { employeeCode: "asc" },
  });
  const published = await prisma.schedule.findMany({
    where: { organizationId: org.id, locationId: location.id, status: "PUBLISHED" },
    include: { _count: { select: { shifts: true } } },
    orderBy: { weekStart: "asc" },
  });
  const bigSchedule = published.find((row) => row._count.shifts >= 1000);
  if (!bigSchedule) throw new Error("perf fixture has no published 1000-shift schedule");

  const manager = await login("audit.perf.manager@audit.test");
  if (!manager) throw new Error("perf manager cannot sign in");

  const draft = await resetPublishDraft({ organizationId: org.id, location, employees });
  const disposable = await resetDisposable({ organizationId: org.id, location, employees });
  const draftShifts = await prisma.shift.count({ where: { scheduleId: draft.id } });
  console.log(`\nvolume: ${employees.length} employees, ${draftShifts} draft shifts for publish, published schedule with ${bigSchedule._count.shifts} shifts\n`);

  console.log("=== employees ===");
  const employeesSmall = await countQueries("employees list, page 1, 10 rows", "/api/manage/employees?perPage=10", manager);
  const employeesLarge = await countQueries("employees list, page 1, 100 rows", "/api/manage/employees?perPage=100", manager);
  await countQueries("employee detail", `/api/manage/employees/${employees[0].id}`, manager);
  await countQueries("employees CSV export (200 rows)", "/api/manage/employees/export", manager);

  const created = await countQueries("employee create", "/api/manage/employees", manager, {
    method: "POST",
    body: { employeeCode: `QRY-${Date.now()}`, firstName: "Query", lastName: "Probe", employmentType: "FULL_TIME" },
    warmup: false,
  });
  const createdId = JSON.parse(created.text || "{}")?.data?.id;
  if (!createdId) throw new Error(`employee create did not return an id: ${created.text.slice(0, 300)}`);
  await countQueries("employee edit", `/api/manage/employees/${createdId}`, manager, {
    method: "PATCH",
    body: { firstName: "QueryEdited" },
    warmup: false,
  });
  await prisma.employee.delete({ where: { id: createdId } });

  console.log("\n=== schedules and shifts ===");
  await countQueries("schedules list", "/api/manage/schedules", manager);
  await countQueries("shift list, 2 shifts", `/api/manage/shifts?scheduleId=${disposable.schedule.id}`, manager);
  await countQueries("shift list, 1000 shifts", `/api/manage/shifts?scheduleId=${bigSchedule.id}`, manager);
  await countQueries("shift detail", `/api/manage/shifts/${disposable.editable.id}`, manager);

  const scheduleCreate = await countQueries("schedule create", "/api/manage/schedules", manager, {
    method: "POST",
    body: { locationId: location.id, weekStart: "2030-01-07" },
    warmup: false,
  });
  const newScheduleId = JSON.parse(scheduleCreate.text || "{}")?.data?.id;
  if (newScheduleId) await prisma.schedule.delete({ where: { id: newScheduleId } });

  const shiftCreate = await countQueries("shift create", "/api/manage/shifts", manager, {
    method: "POST",
    body: {
      scheduleId: disposable.schedule.id,
      employeeId: employees[3].id,
      startAt: "2029-01-04T14:00:00.000Z",
      endAt: "2029-01-04T22:00:00.000Z",
      breakMinutes: 30,
    },
    warmup: false,
  });
  const newShiftId = JSON.parse(shiftCreate.text || "{}")?.data?.id;
  if (newShiftId) await prisma.shift.delete({ where: { id: newShiftId } });

  await countQueries("shift edit", `/api/manage/shifts/${disposable.editable.id}`, manager, {
    method: "PATCH",
    body: { startAt: "2029-01-02T15:00:00.000Z", endAt: "2029-01-02T23:00:00.000Z" },
    warmup: false,
  });
  const publish = await countQueries("schedule publish (4000 shifts)", `/api/manage/schedules/${draft.id}/publish`, manager, {
    method: "POST",
    warmup: false,
  });
  const publishedResult = JSON.parse(publish.text || "{}")?.data;
  await countQueries("shift cancel", `/api/manage/shifts/${disposable.cancellable.id}/cancel`, manager, {
    method: "POST",
    warmup: false,
  });

  console.log("\n=== checks ===");
  check(
    employeesSmall.queries === employeesLarge.queries,
    "employee list query count does not grow with page size",
    `10 rows: ${employeesSmall.queries}, 100 rows: ${employeesLarge.queries}`,
  );
  check(
    employeesSmall.queries <= 20 && employeesLarge.queries <= 20,
    "employee list stays under 20 queries",
    `${employeesLarge.queries} queries`,
    "medium",
  );
  check(
    RESULTS.find((row) => row.label === "employees CSV export (200 rows)").queries <= 20,
    "employee CSV export stays under 20 queries",
    `${RESULTS.find((row) => row.label === "employees CSV export (200 rows)").queries} queries`,
    "medium",
  );
  const smallList = RESULTS.find((row) => row.label === "shift list, 2 shifts");
  const bigList = RESULTS.find((row) => row.label === "shift list, 1000 shifts");
  check(
    smallList.queries === bigList.queries,
    "shift list query count does not grow with the number of shifts",
    `2 shifts: ${smallList.queries}, 1000 shifts: ${bigList.queries}`,
  );
  check(
    smallList.queries <= 20,
    "shift list stays under 20 queries",
    `${bigList.queries} queries`,
    "medium",
  );
  check(
    publish.queries <= 20,
    "schedule publish does not issue one notification batch per shift",
    `${publish.queries} queries for ${publishedResult?.shifts ?? "?"} shifts, ${publishedResult?.notifications ?? "?"} notifications`,
  );
  check(
    publishedResult?.published === true && publishedResult?.shifts === draftShifts,
    "publish measured a full draft schedule",
    `${publishedResult?.shifts} shifts, ${publishedResult?.notifications} notifications`,
    "medium",
  );
  // Each request also resolves the session through a nested include (~9
  // queries), so write endpoints start from that fixed cost. The guard is that
  // the count stays fixed and bounded, not that it matches a read endpoint.
  const writes = ["employee create", "employee edit", "schedule create", "shift create", "shift edit", "shift cancel"];
  for (const label of writes) {
    const row = RESULTS.find((entry) => entry.label === label);
    check(row.queries <= 40, `${label} stays under 40 queries`, `${row.queries} queries`, "medium");
  }

  const summary = {
    maxQueries: Math.max(...RESULTS.filter((row) => !row.check).map((row) => row.queries)),
    results: RESULTS.filter((row) => !row.check),
    checks: RESULTS.filter((row) => row.check),
  };
  summary.pass = summary.checks.filter((row) => row.status === "pass").length;
  summary.fail = summary.checks.filter((row) => row.status === "fail").length;
  mkdirSync(new URL("../audit-results", import.meta.url), { recursive: true });
  writeFileSync(new URL("../audit-results/queries.json", import.meta.url), JSON.stringify(summary, null, 2));
  writeFileSync(new URL("../audit-results/queries-detail.txt", import.meta.url), DETAIL.join("\n"));
  console.log(`\n${JSON.stringify({ maxQueries: summary.maxQueries, pass: summary.pass, fail: summary.fail })}`);
  for (const row of summary.checks.filter((entry) => entry.status === "fail")) {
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
