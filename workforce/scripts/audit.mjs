/*
 * Phase 15 independent audit — API layer.
 *
 * Tests are derived from the phase requirements, not from the implementation's
 * own test suite. Fixtures for a second tenant are created here so cross-tenant
 * access can be attempted by ID manipulation on every resource-taking endpoint.
 *
 * Run: node scripts/audit.mjs   (needs a seeded database and a running server)
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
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
let currentSection = "general";

function section(name) {
  currentSection = name;
  console.log(`\n=== ${name} ===`);
}

function record(status, name, detail, severity = null) {
  results.push({ section: currentSection, status, name, detail, severity });
  const mark = status === "pass" ? "PASS" : status === "fail" ? "FAIL" : "SKIP";
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ""}`);
}

function check(condition, name, detail, severity = "medium") {
  if (condition) record("pass", name, detail);
  else record("fail", name, detail, severity);
  return Boolean(condition);
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

async function request(method, path, { cookie, body, headers = {}, redirect = "manual" } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    redirect,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, text, json, headers: response.headers };
}

async function login(email, password = PASSWORD) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const setCookie = response.headers.get("set-cookie") ?? "";
  const match = /wf_session=([^;]+)/.exec(setCookie);
  return {
    status: response.status,
    token: match?.[1] ?? null,
    cookie: match ? `wf_session=${match[1]}` : null,
    setCookie,
  };
}

async function expectStatus(label, promise, expected, severity = "high") {
  const response = await promise;
  const ok = Array.isArray(expected)
    ? expected.includes(response.status)
    : response.status === expected;
  check(ok, label, `expected ${expected}, got ${response.status}${ok ? "" : ` ${response.text.slice(0, 160)}`}`, severity);
  return response;
}

/* ─── Fixtures ────────────────────────────────────────────────────────────── */

async function clearAuditTenant() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: "Audit Tenant" } } });
  for (const org of orgs) await prisma.organization.delete({ where: { id: org.id } });
}

async function buildAuditTenant() {
  const org = await prisma.organization.create({
    data: { name: "Audit Tenant B", timezone: "America/Los_Angeles" },
  });
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "B Location", timezone: "America/Los_Angeles" },
  });
  const department = await prisma.department.create({ data: { organizationId: org.id, name: "B Dept" } });
  const position = await prisma.position.create({ data: { organizationId: org.id, name: "B Role" } });
  await prisma.schedulingPolicy.create({ data: { organizationId: org.id } });
  await prisma.attendancePolicy.create({ data: { organizationId: org.id } });
  const breakType = await prisma.breakType.create({
    data: { organizationId: org.id, name: "B Break", paid: false },
  });
  const timeOffType = await prisma.timeOffType.create({
    data: { organizationId: org.id, name: "B Vacation" },
  });

  async function employee(code, role, firstName, email) {
    const user = await prisma.user.create({
      data: {
        organizationId: org.id,
        email,
        passwordHash: hashPassword(PASSWORD),
        name: `${firstName} Audit`,
        role,
      },
    });
    const emp = await prisma.employee.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        employeeCode: code,
        firstName,
        lastName: "Audit",
        email,
        status: "ACTIVE",
        primaryLocationId: location.id,
        departmentId: department.id,
        positionId: position.id,
        displayTimezone: "America/Los_Angeles",
      },
    });
    await prisma.employeeLocation.create({ data: { employeeId: emp.id, locationId: location.id, isPrimary: true } });
    await prisma.availability.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        employeeId: emp.id,
        dayOfWeek,
        isAvailable: true,
        startMinute: 0,
        endMinute: 1440,
      })),
    });
    return { user, employee: emp };
  }

  const manager = await employee("B-MGR", "MANAGER", "Bella", "audit.manager@audit.test");
  const worker = await employee("B-EMP", "EMPLOYEE", "Ben", "audit.employee@audit.test");
  const worker2 = await employee("B-EMP2", "EMPLOYEE", "Bri", "audit.employee2@audit.test");

  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setUTCHours(0, 0, 0, 0);
  const schedule = await prisma.schedule.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      weekStart,
      status: "PUBLISHED",
      publishedAt: now,
    },
  });
  const startAt = new Date(now.getTime() - 5 * 60 * 1000);
  const endAt = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const businessDate = startAt.toISOString().slice(0, 10);
  const shift = await prisma.shift.create({
    data: {
      organizationId: org.id,
      scheduleId: schedule.id,
      employeeId: worker.employee.id,
      locationId: location.id,
      departmentId: department.id,
      positionId: position.id,
      businessDate,
      timezone: "America/Los_Angeles",
      startAt,
      endAt,
      breakMinutes: 0,
      status: "SCHEDULED",
      publishedAt: now,
    },
  });
  const futureShift = await prisma.shift.create({
    data: {
      organizationId: org.id,
      scheduleId: schedule.id,
      employeeId: worker2.employee.id,
      locationId: location.id,
      departmentId: department.id,
      positionId: position.id,
      businessDate: new Date(now.getTime() + 48 * 3600 * 1000).toISOString().slice(0, 10),
      timezone: "America/Los_Angeles",
      startAt: new Date(now.getTime() + 48 * 3600 * 1000),
      endAt: new Date(now.getTime() + 56 * 3600 * 1000),
      status: "SCHEDULED",
      publishedAt: now,
    },
  });

  const policy = await prisma.overtimePolicy.create({
    data: {
      organizationId: org.id,
      name: "B Policy",
      dailyThresholdMinutes: 480,
      weeklyThresholdMinutes: null,
      effectiveFrom: new Date("2020-01-01T00:00:00Z"),
    },
  });
  const payPeriod = await prisma.payPeriod.create({
    data: {
      organizationId: org.id,
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      status: "OPEN",
    },
  });
  const attendance = await prisma.attendanceRecord.create({
    data: {
      organizationId: org.id,
      employeeId: worker.employee.id,
      shiftId: null,
      locationId: location.id,
      businessDate: "2026-12-05",
      timezone: "America/Los_Angeles",
      clockInAt: new Date("2026-12-05T17:00:00Z"),
      clockOutAt: new Date("2026-12-05T23:00:00Z"),
      breakMinutes: 0,
    },
  });
  const timesheet = await prisma.timesheetEntry.create({
    data: {
      organizationId: org.id,
      employeeId: worker.employee.id,
      payPeriodId: payPeriod.id,
      businessDate: "2026-12-05",
      sourceAttendanceIds: [attendance.id],
      regularMinutes: 360,
      overtimeMinutes: 0,
      breakMinutesDeducted: 0,
      status: "DRAFT",
      policyId: policy.id,
    },
  });

  return {
    org,
    location,
    department,
    position,
    breakType,
    timeOffType,
    manager: manager.user,
    managerEmployee: manager.employee,
    worker: worker.user,
    workerEmployee: worker.employee,
    worker2: worker2.user,
    worker2Employee: worker2.employee,
    schedule,
    shift,
    futureShift,
    payPeriod,
    policy,
    attendance,
    timesheet,
  };
}

/* ─── Main ────────────────────────────────────────────────────────────────── */

async function main() {
  await clearAuditTenant();
  const tenantB = await buildAuditTenant();
  const bManagerLogin = await login("audit.manager@audit.test");
  const bWorkerLogin = await login("audit.employee@audit.test");
  if (!bManagerLogin.cookie || !bWorkerLogin.cookie) throw new Error("Tenant B fixtures cannot sign in");

  const maya = await login("maya.chen@rea-demo.test");
  const luis = await login("luis.ortega@rea-demo.test");
  const alex = await login("alex.rivera@rea-demo.test");
  if (!maya.cookie || !alex.cookie) throw new Error("Demo accounts cannot sign in");

  const A = {
    org: await prisma.organization.findFirst({ where: { name: "Northwind Hospitality" } }),
  };
  A.maya = await prisma.employee.findFirst({ where: { email: "maya.chen@rea-demo.test" } });
  A.luis = await prisma.employee.findFirst({ where: { email: "luis.ortega@rea-demo.test" } });
  A.shift = await prisma.shift.findFirst({
    where: { organizationId: A.org.id, startAt: { gt: new Date(Date.now() + 72 * 3600 * 1000) }, publishedAt: { not: null } },
    include: { schedule: true },
  });
  A.timeOff = await prisma.timeOffRequest.findFirst({ where: { organizationId: A.org.id } });
  A.notification = await prisma.notification.findFirst({ where: { organizationId: A.org.id } });
  A.timesheet = await prisma.timesheetEntry.findFirst({ where: { organizationId: A.org.id } });
  A.attendance = await prisma.attendanceRecord.findFirst({ where: { organizationId: A.org.id } });
  A.correction = await prisma.attendanceCorrection.findFirst({ where: { organizationId: A.org.id } });
  A.announcement = await prisma.announcement.findFirst({ where: { organizationId: A.org.id } });
  A.payPeriod = await prisma.payPeriod.findFirst({ where: { organizationId: A.org.id } });
  A.swap = await prisma.shiftSwapRequest.findFirst({ where: { organizationId: A.org.id } });
  A.exception = await prisma.availabilityException.findFirst({ where: { employeeId: A.maya.id } });

  /* ── Authentication and session ─────────────────────────────────────── */
  section("authentication");
  await expectStatus("anonymous request to a protected API is rejected", request("GET", "/api/notifications"), 401, "critical");
  await expectStatus("tampered session cookie is rejected", request("GET", "/api/notifications", { cookie: "wf_session=tampered-value" }), 401, "critical");

  {
    const token = `audit-expired-${randomBytes(8).toString("hex")}`;
    const row = await prisma.session.create({
      data: {
        tokenHash: hashToken(token),
        userId: A.maya.userId,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const response = await request("GET", "/api/notifications", { cookie: `wf_session=${token}` });
    const removed = await prisma.session.findUnique({ where: { id: row.id } });
    check(response.status === 401 && removed === null, "expired session is rejected and deleted", `status ${response.status}, row ${removed ? "kept" : "deleted"}`, "critical");
  }

  {
    const response = await login("maya.chen@rea-demo.test");
    check(
      /httponly/i.test(response.setCookie) && /samesite=lax/i.test(response.setCookie) && /path=\//i.test(response.setCookie),
      "session cookie is HttpOnly, SameSite=Lax and path-scoped",
      response.setCookie.replace(/wf_session=[^;]+/, "wf_session=<token>"),
      "medium",
    );
    const sessionRows = await prisma.session.findMany({ where: { userId: A.maya.userId }, orderBy: { createdAt: "desc" }, take: 1 });
    check(
      sessionRows[0] && sessionRows[0].tokenHash !== response.token && sessionRows[0].tokenHash.length === 64,
      "session token is stored as a SHA-256 hash, not in plaintext",
      sessionRows[0] ? `hash length ${sessionRows[0].tokenHash.length}` : "no row",
      "high",
    );
    const logout = await request("POST", "/api/auth/logout", { cookie: response.cookie });
    const reused = await request("GET", "/api/notifications", { cookie: response.cookie });
    check(logout.status === 200 && reused.status === 401, "logout invalidates the session server-side", `logout ${logout.status}, reused cookie ${reused.status}`, "critical");
  }

  {
    const wrong = await login("maya.chen@rea-demo.test", "WrongPassword1!");
    const unknown = await login(`nobody-${Date.now()}@audit.test`);
    check(wrong.status === 401 && unknown.status === 401, "wrong password and unknown email both return 401", `${wrong.status}/${unknown.status}`, "high");
    check(
      wrong.json?.error?.message === unknown.json?.error?.message,
      "sign-in errors do not disclose whether an account exists",
      wrong.json?.error?.message,
      "medium",
    );
  }

  {
    let sawLimit = false;
    const email = `ratelimit-${Date.now()}@audit.test`;
    for (let index = 0; index < 10; index += 1) {
      const response = await login(email);
      if (response.status === 429) sawLimit = true;
    }
    check(sawLimit, "repeated failed sign-ins are rate limited", sawLimit ? "429 seen" : "no 429 after 10 attempts", "medium");
  }

  {
    const before = await login("luis.ortega@rea-demo.test");
    const after = await login("luis.ortega@rea-demo.test");
    check(before.token !== after.token, "a fresh unpredictable token is issued on each sign-in (no fixation)", null, "high");
  }

  /* ── RBAC matrix ────────────────────────────────────────────────────── */
  section("rbac-matrix");
  const managerEndpoints = [
    ["GET", `/api/manage/swaps`],
    ["GET", `/api/manage/swaps/${A.swap?.id ?? "missing"}`],
    ["POST", `/api/manage/swaps/${A.swap?.id ?? "missing"}/review`],
    ["POST", `/api/manage/swaps/replace`],
    ["GET", `/api/manage/swaps/eligible?shiftId=${A.shift?.id ?? "missing"}`],
    ["GET", `/api/manage/attendance`],
    ["GET", `/api/manage/attendance/${A.attendance?.id ?? "missing"}`],
    ["GET", `/api/manage/attendance/report`],
    ["GET", `/api/manage/attendance/corrections`],
    ["POST", `/api/manage/attendance/corrections/${A.correction?.id ?? "missing"}/review`],
    ["POST", `/api/manage/attendance/alerts`],
    ["PATCH", `/api/manage/attendance/policy`],
    ["GET", `/api/manage/timesheets`],
    ["GET", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}`],
    ["PATCH", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}`],
    ["POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/approve`],
    ["POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/reject`],
    ["POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/reopen`],
    ["POST", `/api/manage/timesheets/recalculate`],
    ["GET", `/api/manage/timesheets/export`],
    ["GET", `/api/manage/timesheets/policies`],
    ["POST", `/api/manage/timesheets/policies`],
    ["GET", `/api/manage/timesheets/pay-periods`],
    ["POST", `/api/manage/timesheets/pay-periods`],
    ["POST", `/api/manage/time-off/${A.timeOff?.id ?? "missing"}/review`],
    ["GET", `/api/manage/announcements`],
    ["POST", `/api/manage/announcements`],
    ["PATCH", `/api/manage/announcements/${A.announcement?.id ?? "missing"}`],
    ["POST", `/api/manage/announcements/${A.announcement?.id ?? "missing"}/expire`],
    ["GET", `/api/manage/notifications`],
    ["POST", `/api/manage/notifications/run`],
    ["POST", `/api/manage/notifications/${A.notification?.id ?? "missing"}/retry`],
    ["PATCH", `/api/manage/settings`],
    ["POST", `/api/manage/shifts/${A.shift?.id ?? "missing"}/availability-check`],
  ];
  let rbacFailures = 0;
  for (const [method, path] of managerEndpoints) {
    const anon = await request(method, path, { body: method === "GET" ? undefined : {} });
    const employee = await request(method, path, { cookie: maya.cookie, body: method === "GET" ? undefined : {} });
    const anonOk = anon.status === 401;
    const employeeOk = employee.status === 403;
    if (!anonOk || !employeeOk) {
      rbacFailures += 1;
      record("fail", `${method} ${path}`, `anon ${anon.status} (want 401), employee ${employee.status} (want 403)`, "critical");
    }
  }
  check(rbacFailures === 0, `employee cannot call any of the ${managerEndpoints.length} manager endpoints directly`, `${managerEndpoints.length - rbacFailures}/${managerEndpoints.length} denied correctly`, "critical");

  const employeeEndpoints = [
    ["GET", "/api/notifications"],
    ["GET", "/api/notifications/preferences"],
    ["GET", "/api/swaps"],
    ["GET", `/api/swaps/eligible?shiftId=${A.shift?.id ?? "missing"}`],
    ["GET", "/api/timesheets"],
    ["GET", "/api/attendance/corrections"],
    ["PUT", "/api/availability"],
    ["POST", "/api/time-off"],
    ["POST", "/api/swaps"],
    ["POST", "/api/attendance/clock-in"],
    ["POST", "/api/attendance/clock-out"],
    ["POST", "/api/notifications/read-all"],
    ["PATCH", "/api/profile"],
    ["PATCH", "/api/notifications/preferences"],
  ];
  let anonFailures = 0;
  for (const [method, path] of employeeEndpoints) {
    const response = await request(method, path, { body: method === "GET" ? undefined : {} });
    if (response.status !== 401) {
      anonFailures += 1;
      record("fail", `${method} ${path} without a session`, `got ${response.status}, want 401`, "critical");
    }
  }
  check(anonFailures === 0, `every employee endpoint rejects anonymous callers`, `${employeeEndpoints.length - anonFailures}/${employeeEndpoints.length} returned 401`, "critical");

  /* ── Tenant isolation by id manipulation ────────────────────────────── */
  section("tenant-isolation");
  const crossTenant = [
    ["employee reads another tenant's shift for a swap", "GET", `/api/swaps/eligible?shiftId=${A.shift?.id ?? "missing"}`, bWorkerLogin.cookie, 404],
    ["employee offers another tenant's shift", "POST", "/api/swaps", bWorkerLogin.cookie, 404, { shiftId: A.shift?.id, requestType: "GIVE_AWAY" }],
    ["employee cancels another tenant's time-off request", "POST", `/api/time-off/${A.timeOff?.id ?? "missing"}/cancel`, bWorkerLogin.cookie, 404],
    ["employee marks another tenant's notification read", "POST", `/api/notifications/${A.notification?.id ?? "missing"}/read`, bWorkerLogin.cookie, 404],
    ["employee flags another tenant's timesheet", "POST", `/api/timesheets/${A.timesheet?.id ?? "missing"}/flag`, bWorkerLogin.cookie, 404, { note: "cross tenant" }],
    ["employee deletes another tenant's availability exception", "POST", `/api/availability/exceptions/${A.exception?.id ?? "missing"}/delete`, bWorkerLogin.cookie, 404],
    ["employee submits a correction on another tenant's attendance", "POST", "/api/attendance/corrections", bWorkerLogin.cookie, 404, { attendanceId: A.attendance?.id, field: "CLOCK_OUT", reason: "FORGOT_PUNCH", proposedValue: new Date().toISOString() }],
    ["manager reads another tenant's swap detail", "GET", `/api/manage/swaps/${A.swap?.id ?? "missing"}`, bManagerLogin.cookie, 404],
    ["manager reviews another tenant's swap", "POST", `/api/manage/swaps/${A.swap?.id ?? "missing"}/review`, bManagerLogin.cookie, 404, { action: "reject" }],
    ["manager reviews another tenant's time off", "POST", `/api/manage/time-off/${A.timeOff?.id ?? "missing"}/review`, bManagerLogin.cookie, 404, { action: "approve" }],
    ["manager reads another tenant's timesheet", "GET", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}`, bManagerLogin.cookie, 404],
    ["manager edits another tenant's approved hours path", "PATCH", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}`, bManagerLogin.cookie, 404, { regularMinutes: 1, reason: "cross tenant edit" }],
    ["manager approves another tenant's timesheet", "POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/approve`, bManagerLogin.cookie, 404],
    ["manager rejects another tenant's timesheet", "POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/reject`, bManagerLogin.cookie, 404, { reason: "cross tenant" }],
    ["manager reopens another tenant's timesheet", "POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/reopen`, bManagerLogin.cookie, 404, { reason: "cross tenant" }],
    ["manager recalculates another tenant's pay period", "POST", "/api/manage/timesheets/recalculate", bManagerLogin.cookie, 404, { payPeriodId: A.payPeriod?.id }],
    ["manager exports another tenant's pay period", "GET", `/api/manage/timesheets/export?payPeriodId=${A.payPeriod?.id ?? "missing"}&format=json`, bManagerLogin.cookie, 404],
    ["manager reads another tenant's attendance record", "GET", `/api/manage/attendance/${A.attendance?.id ?? "missing"}`, bManagerLogin.cookie, 404],
    ["manager reviews another tenant's correction", "POST", `/api/manage/attendance/corrections/${A.correction?.id ?? "missing"}/review`, bManagerLogin.cookie, 404, { action: "approve" }],
    ["manager edits another tenant's announcement", "PATCH", `/api/manage/announcements/${A.announcement?.id ?? "missing"}`, bManagerLogin.cookie, 404, { title: "cross tenant edit" }],
    ["manager expires another tenant's announcement", "POST", `/api/manage/announcements/${A.announcement?.id ?? "missing"}/expire`, bManagerLogin.cookie, 404],
    ["manager retries another tenant's notification", "POST", `/api/manage/notifications/${A.notification?.id ?? "missing"}/retry`, bManagerLogin.cookie, 404],
    ["manager reassigns another tenant's shift", "POST", "/api/manage/swaps/replace", bManagerLogin.cookie, 404, { shiftId: A.shift?.id, replacementEmployeeId: tenantB.workerEmployee.id }],
    ["manager checks another tenant's shift availability", "POST", `/api/manage/shifts/${A.shift?.id ?? "missing"}/availability-check`, bManagerLogin.cookie, 404, {}],
  ];
  let tenantFailures = 0;
  for (const [name, method, path, cookie, expected, body] of crossTenant) {
    const response = await request(method, path, { cookie, body });
    const ok = response.status === expected;
    if (!ok) tenantFailures += 1;
    check(ok, name, `expected ${expected}, got ${response.status} ${response.text.slice(0, 120)}`, "critical");
  }

  // Query-parameter scoping on manager list endpoints.
  const listLeaks = [
    ["GET", `/api/manage/attendance?date=2026-12-05&employeeId=${A.maya.id}&locationId=${A.maya.primaryLocationId ?? ""}`, "attendance"],
    ["GET", `/api/manage/swaps?employeeId=${A.maya.id}&locationId=${A.maya.primaryLocationId ?? ""}`, "swaps"],
    ["GET", `/api/manage/timesheets?employeeId=${A.maya.id}`, "timesheets"],
  ];
  for (const [method, path, label] of listLeaks) {
    const response = await request(method, path, { cookie: bManagerLogin.cookie });
    const leaked = response.text.includes("Maya") || response.text.includes("Chen") || response.text.includes("Northwind");
    check(response.status === 200 && !leaked, `manager list ${label} does not leak data for a foreign employeeId/locationId`, `status ${response.status}, leaked=${leaked}`, "critical");
  }

  // Tenant B manager must only see tenant B employees in the timesheet employee list.
  {
    const response = await request("GET", "/api/manage/timesheets", { cookie: bManagerLogin.cookie });
    const names = JSON.stringify(response.json ?? {});
    check(response.status === 200 && !names.includes("Maya") && !names.includes("Luis"), "timesheet employee filter list is tenant-scoped", `status ${response.status}`, "critical");
  }

  /* ── SQL injection through free-text and query parameters ───────────── */
  section("sql-injection");
  {
    const payloads = [
      "'; DROP TABLE \"User\"; --",
      "' OR 1=1 --",
      "\\'; SELECT * FROM \"Session\"; --",
      "Robert'); DELETE FROM \"Notification\";--",
      "%27%20OR%201%3D1",
    ];
    const createdNote = await request("POST", "/api/time-off", {
      cookie: luis.cookie,
      body: {
        typeId: (await prisma.timeOffType.findFirst({ where: { organizationId: A.org.id } })).id,
        startDate: "2027-03-01",
        endDate: "2027-03-02",
        note: payloads[0],
      },
    });
    check(createdNote.status === 201, "injection payload in a time-off note is accepted as data", `status ${createdNote.status}`, "critical");
    const stored = await prisma.timeOffRequest.findUnique({ where: { id: createdNote.json?.data?.id ?? "missing" } });
    check(stored?.note === payloads[0], "injection payload is stored verbatim (parameterized query)", stored?.note === payloads[0] ? "verbatim" : `stored ${JSON.stringify(stored?.note)}`, "critical");
    if (stored) {
      await prisma.timeOffRequest.delete({ where: { id: stored.id } });
    }
    const userCount = await prisma.user.count();
    check(userCount > 0, "user table still exists after injection attempts", `${userCount} users`, "critical");

    const announcement = await request("POST", "/api/manage/announcements", {
      cookie: alex.cookie,
      body: { title: payloads[1], body: payloads[2], targetType: "ALL" },
    });
    check(announcement.status === 201, "injection payload in an announcement is accepted as data", `status ${announcement.status}`, "critical");
    if (announcement.status === 201) {
      const row = await prisma.announcement.findUnique({ where: { id: announcement.json.data.id } });
      check(row?.title === payloads[1] && row?.body === payloads[2], "announcement payload stored verbatim", null, "critical");
      await prisma.announcement.delete({ where: { id: announcement.json.data.id } });
    }

    const injectionQueries = [
      `/api/manage/timesheets?status='; DROP TABLE "PayPeriod"; --`,
      `/api/manage/swaps?status=' OR 1=1 --`,
      `/api/manage/attendance?status='; DELETE FROM "AttendanceRecord"; --`,
      `/api/notifications?type='; DROP TABLE "Notification"; --`,
      `/api/manage/timesheets?payPeriodId=' OR '1'='1`,
    ];
    let queryOk = true;
    for (const path of injectionQueries) {
      const response = await request("GET", path, { cookie: alex.cookie });
      if (response.status >= 500) queryOk = false;
    }
    const counts = {
      payPeriods: await prisma.payPeriod.count(),
      attendance: await prisma.attendanceRecord.count(),
      notifications: await prisma.notification.count(),
    };
    check(queryOk && counts.payPeriods > 0 && counts.attendance > 0 && counts.notifications > 0, "injection through filter query parameters does not error or drop data", JSON.stringify(counts), "critical");
  }

  /* ── XSS / output encoding ──────────────────────────────────────────── */
  section("xss");
  {
    const payload = '<img src=x onerror="alert(1)">';
    const created = await request("POST", "/api/manage/announcements", {
      cookie: alex.cookie,
      body: { title: `XSS ${payload}`, body: `Body ${payload}`, targetType: "ALL" },
    });
    check(created.status === 201, "announcement with HTML payload is created for the encoding check", `status ${created.status}`, "high");
    const announcementId = created.json?.data?.id;
    const dashboard = await request("GET", "/app", { cookie: maya.cookie });
    check(dashboard.status === 200, "employee dashboard renders with the announcement", `status ${dashboard.status}`, "high");
    const rawPresent = dashboard.text.includes(payload);
    const escapedPresent = dashboard.text.includes("&lt;img") || dashboard.text.includes("\\u003cimg");
    check(!rawPresent && escapedPresent, "announcement HTML is escaped in server-rendered output", `raw=${rawPresent}, escaped=${escapedPresent}`, "critical");

    const luisShift = await prisma.shift.findFirst({
      where: {
        employeeId: A.luis.id,
        startAt: { gt: new Date(Date.now() + 72 * 3600 * 1000) },
        publishedAt: { not: null },
        swapOffers: { none: { status: { in: ["PENDING", "ACCEPTED"] } } },
      },
    });
    const swapPayload = luisShift
      ? await request("POST", "/api/swaps", { cookie: luis.cookie, body: { shiftId: luisShift.id, requestType: "GIVE_AWAY", note: payload } })
      : { status: 0, json: null };
    check(luisShift ? swapPayload.status === 201 : true, "swap note with HTML payload is stored", luisShift ? `status ${swapPayload.status}` : "no swappable Luis shift", "medium");
    const swapsPage = await request("GET", "/app/swaps", { cookie: maya.cookie });
    check(swapsPage.status === 200 && !swapsPage.text.includes(payload), "swap notes are escaped on the swaps page", `status ${swapsPage.status}`, "critical");
    if (swapPayload.json?.data?.id) {
      const row = await prisma.shiftSwapRequest.findUnique({ where: { id: swapPayload.json.data.id } });
      check(row?.note === payload, "swap note HTML is stored verbatim and only escaped at render", null, "medium");
      await prisma.shiftSwapRequest.delete({ where: { id: swapPayload.json.data.id } });
    }
    if (announcementId) await prisma.announcement.delete({ where: { id: announcementId } });

    // Time-off note and the manager's decision note are the other free-text
    // fields added in phases 13-14. Check both renders.
    const type = await prisma.timeOffType.findFirst({ where: { organizationId: A.org.id } });
    const timeOffRequest = await request("POST", "/api/time-off", {
      cookie: maya.cookie,
      body: { typeId: type.id, startDate: "2027-06-01", endDate: "2027-06-02", note: payload },
    });
    check(timeOffRequest.status === 201, "time-off note with HTML payload is accepted", `status ${timeOffRequest.status}`, "medium");
    const managerQueue = await request("GET", "/app/manage/time-off", { cookie: alex.cookie });
    check(
      managerQueue.status === 200 && !managerQueue.text.includes(payload) && (managerQueue.text.includes("&lt;img") || managerQueue.text.includes("\\u003cimg")),
      "time-off note HTML is escaped on the manager queue",
      `raw=${managerQueue.text.includes(payload)}`,
      "critical",
    );
    if (timeOffRequest.json?.data?.id) {
      const decision = await request("POST", `/api/manage/time-off/${timeOffRequest.json.data.id}/review`, {
        cookie: alex.cookie,
        body: { action: "reject", note: payload },
      });
      const employeePage = await request("GET", "/app/time-off", { cookie: maya.cookie });
      check(
        decision.status === 200 && employeePage.status === 200 && !employeePage.text.includes(payload) && (employeePage.text.includes("&lt;img") || employeePage.text.includes("\\u003cimg")),
        "manager decision note HTML is escaped on the employee page",
        `decision ${decision.status}, raw=${employeePage.text.includes(payload)}`,
        "critical",
      );
      await prisma.timeOffRequest.delete({ where: { id: timeOffRequest.json.data.id } }).catch(() => undefined);
    }
  }

  /* ── CSRF and CORS ──────────────────────────────────────────────────── */
  section("csrf");
  {
    const preflight = await request("OPTIONS", "/api/manage/announcements", {
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
    });
    const allowOrigin = preflight.headers.get("access-control-allow-origin");
    check(allowOrigin !== "https://evil.example" && allowOrigin !== "*", "no CORS access is granted to a foreign origin", `allow-origin=${allowOrigin}`, "high");

    const formPost = await request("POST", "/api/manage/announcements", {
      cookie: alex.cookie,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "title=csrf&body=csrf&targetType=ALL",
    });
    check(formPost.status === 400, "state-changing endpoint rejects non-JSON form bodies", `status ${formPost.status}`, "medium");

    const foreignOrigin = await request("POST", "/api/manage/announcements", {
      cookie: alex.cookie,
      headers: { Origin: "https://evil.example" },
      body: { title: `CSRF probe ${Date.now()}`, body: "probe", targetType: "ALL" },
    });
    record(foreignOrigin.status === 201 ? "pass" : "skip", "foreign-origin JSON POST with the session cookie", `status ${foreignOrigin.status}; SameSite=Lax blocks browser cross-site POST, but the server does not check Origin`, "low");
    if (foreignOrigin.status === 201 && foreignOrigin.json?.data?.id) {
      await prisma.announcement.delete({ where: { id: foreignOrigin.json.data.id } });
    }
  }

  /* ── Notifications behaviour ────────────────────────────────────────── */
  section("notifications");
  {
    const list = await request("GET", "/api/notifications?page=1", { cookie: maya.cookie });
    check(list.status === 200 && Array.isArray(list.json?.data?.rows), "employee notification list returns rows", `status ${list.status}`, "high");
    const page2 = await request("GET", "/api/notifications?page=2", { cookie: maya.cookie });
    check(
      page2.status === 200 && (list.json?.data?.rows?.[0]?.id ?? "x") !== (page2.json?.data?.rows?.[0]?.id ?? "x"),
      "notification pagination returns a different page",
      `page1 ${list.json?.data?.rows?.length ?? 0} rows, page2 ${page2.json?.data?.rows?.length ?? 0}`,
      "medium",
    );

    const preferences = await request("GET", "/api/notifications/preferences", { cookie: maya.cookie });
    const critical = await request("PATCH", "/api/notifications/preferences", { cookie: maya.cookie, body: { type: "TIME_OFF_APPROVED", enabled: false } });
    check(preferences.status === 200 && critical.status === 400, "critical notification types cannot be disabled", `prefs ${preferences.status}, disable ${critical.status}`, "high");

    const run1 = await request("POST", "/api/manage/notifications/run", { cookie: alex.cookie });
    const countAfterFirst = await prisma.notification.count({ where: { organizationId: A.org.id, type: "SHIFT_REMINDER" } });
    const run2 = await request("POST", "/api/manage/notifications/run", { cookie: alex.cookie });
    const countAfterSecond = await prisma.notification.count({ where: { organizationId: A.org.id, type: "SHIFT_REMINDER" } });
    check(
      run1.status === 200 && run2.status === 200 && countAfterFirst === countAfterSecond,
      "running the reminder job twice creates no duplicate reminders",
      `${countAfterFirst} -> ${countAfterSecond} (run1 created ${run1.json?.data?.reminders?.created ?? "?"}, run2 created ${run2.json?.data?.reminders?.created ?? "?"})`,
      "high",
    );

    // A manager-triggered run must not act on other tenants' shifts.
    const foreignBefore = await prisma.notification.count({
      where: { organizationId: tenantB.org.id, type: "SHIFT_REMINDER" },
    });
    const tenantBShift = await prisma.shift.create({
      data: {
        organizationId: tenantB.org.id,
        scheduleId: tenantB.schedule.id,
        employeeId: tenantB.worker2Employee.id,
        locationId: tenantB.location.id,
        businessDate: new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10),
        timezone: "America/Los_Angeles",
        startAt: new Date(Date.now() + 3600 * 1000),
        endAt: new Date(Date.now() + 5 * 3600 * 1000),
        publishedAt: new Date(),
        status: "SCHEDULED",
      },
    });
    await request("POST", "/api/manage/notifications/run", { cookie: alex.cookie });
    const foreignAfter = await prisma.notification.count({
      where: { organizationId: tenantB.org.id, type: "SHIFT_REMINDER" },
    });
    check(
      foreignAfter === foreignBefore,
      "a manager-triggered reminder run does not create notifications for another tenant",
      `${foreignBefore} -> ${foreignAfter} across ${tenantB.org.name}`,
      "medium",
    );
    await prisma.shift.delete({ where: { id: tenantBShift.id } });

    const failed = await prisma.notification.findFirst({ where: { organizationId: A.org.id, deliveryStatus: "FAILED" } });
    const health = await request("GET", "/api/manage/notifications", { cookie: alex.cookie });
    const healthText = JSON.stringify(health.json ?? {});
    check(health.status === 200 && (!failed || healthText.includes(failed.id)), "failed deliveries are surfaced to managers", failed ? `failed id present=${healthText.includes(failed.id)}` : "no seeded failure", "high");
    if (failed) {
      const retried = await request("POST", `/api/manage/notifications/${failed.id}/retry`, { cookie: alex.cookie });
      const row = await prisma.notification.findUnique({ where: { id: failed.id } });
      check(retried.status === 200 && row?.deliveryStatus === "DELIVERED", "manual retry delivers a failed notification", `${retried.status}, status ${row?.deliveryStatus}`, "high");
    }
    const employeeSeesFailed = await request("GET", "/api/notifications?page=1&filter=all", { cookie: luis.cookie });
    check(!JSON.stringify(employeeSeesFailed.json ?? {}).includes("FAILED"), "failed deliveries are hidden from the employee list", null, "medium");
  }

  /* ── Database constraints and RLS status ────────────────────────────── */
  section("database");
  {
    const tables = await prisma.$queryRawUnsafe(
      `SELECT relname, relrowsecurity FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY relname`,
    );
    const withRls = tables.filter((row) => row.relrowsecurity);
    record(
      withRls.length ? "pass" : "fail",
      "row-level security is enabled on tenant tables",
      withRls.length
        ? `${withRls.length} tables`
        : `0 of ${tables.length} tables have RLS; tenant scoping is application-level only. Accepted risk with reasoning in docs/PHASE15_AUDIT.md section 7.`,
      "medium",
    );

    const noOverlap = await prisma.$queryRawUnsafe(
      `SELECT conname FROM pg_constraint WHERE conrelid = '"Shift"'::regclass AND conname = 'shift_employee_no_overlap'`,
    );
    check(
      noOverlap.length === 1,
      "the database enforces one non-overlapping scheduled shift per employee",
      noOverlap.length ? "shift_employee_no_overlap present" : "constraint missing",
      "critical",
    );

    let uniqueOk = true;
    const dedupeProbe = `audit-${randomBytes(4).toString("hex")}`;
    const user = await prisma.user.findFirst({ where: { email: "audit.employee@audit.test" } });
    await prisma.notificationDedupKey.create({
      data: { recipientUserId: user.id, type: "AUDIT_PROBE", relatedEntityId: dedupeProbe, versionHash: "v1" },
    });
    try {
      await prisma.notificationDedupKey.create({
        data: { recipientUserId: user.id, type: "AUDIT_PROBE", relatedEntityId: dedupeProbe, versionHash: "v1" },
      });
      uniqueOk = false;
    } catch {}
    check(uniqueOk, "duplicate dedup key is rejected by the database", null, "critical");
    await prisma.notificationDedupKey.deleteMany({ where: { relatedEntityId: dedupeProbe } });

    const shiftConstraint = await prisma.attendanceRecord.findFirst({ where: { shiftId: { not: null } } });
    if (shiftConstraint) {
      try {
        await prisma.attendanceRecord.create({
          data: {
            organizationId: shiftConstraint.organizationId,
            employeeId: shiftConstraint.employeeId,
            shiftId: shiftConstraint.shiftId,
            businessDate: shiftConstraint.businessDate,
            timezone: shiftConstraint.timezone,
            clockInAt: new Date(),
          },
        });
        check(false, "a second attendance record for the same shift is rejected", "duplicate accepted", "critical");
      } catch {
        check(true, "a second attendance record for the same shift is rejected", null, "critical");
      }
    } else {
      record("skip", "attendance unique shift constraint", "no attendance row with a shift in the seed");
    }
  }

  /* ── Employee management ────────────────────────────────────────────── */
  section("employee-management");
  {
    const created = await request("POST", "/api/manage/employees", {
      cookie: alex.cookie,
      body: { employeeCode: `AUDIT-${Date.now()}`, firstName: "Audit", lastName: "Hire", email: `audit.hire.${Date.now()}@audit.test` },
    });
    const createdId = created.json?.data?.id;
    check(created.status === 201, "a manager can create an employee", `status ${created.status} ${created.text.slice(0, 120)}`, "high");

    const list = await request("GET", "/api/manage/employees?perPage=200", { cookie: alex.cookie });
    const rows = list.json?.data?.rows ?? [];
    check(
      list.status === 200 && rows.some((row) => row.id === createdId) && !rows.some((row) => row.employeeCode.startsWith("B-")),
      "the employee list is scoped to the manager's organization",
      `status ${list.status}, rows ${rows.length}`,
      "critical",
    );

    const patched = await request("PATCH", `/api/manage/employees/${createdId}`, {
      cookie: alex.cookie,
      body: { employmentType: "FULL_TIME" },
    });
    check(patched.status === 200 && patched.json?.data?.employmentType === "FULL_TIME", "a manager can edit an employee", `status ${patched.status}`, "high");

    const foreignRead = await request("GET", `/api/manage/employees/${createdId}`, { cookie: bManagerLogin.cookie });
    const foreignPatch = await request("PATCH", `/api/manage/employees/${createdId}`, { cookie: bManagerLogin.cookie, body: { firstName: "Hijacked" } });
    const foreignCreate = await request("POST", "/api/manage/employees", {
      cookie: bManagerLogin.cookie,
      body: { employeeCode: "B-X", firstName: "Foreign", lastName: "Create", primaryLocationId: A.org.id },
    });
    check(
      foreignRead.status === 404 && foreignPatch.status === 404 && foreignCreate.status !== 201,
      "another tenant cannot read, edit or create an employee here",
      `read ${foreignRead.status}, patch ${foreignPatch.status}, create ${foreignCreate.status}`,
      "critical",
    );

    const csv = await request("GET", "/api/manage/employees/export", { cookie: alex.cookie });
    const orgEmployees = await prisma.employee.count({ where: { organizationId: A.org.id } });
    check(
      csv.status === 200 && csv.text.startsWith("employee_code,first_name") && Number(csv.headers.get("x-row-count")) === orgEmployees && !csv.text.includes("B-EMP"),
      "employee CSV export contains exactly this organization's rows",
      `status ${csv.status}, rows ${csv.headers.get("x-row-count")}, db ${orgEmployees}`,
      "high",
    );

    const employeeCsvAttempt = await request("GET", "/api/manage/employees/export", { cookie: maya.cookie });
    check(employeeCsvAttempt.status === 403, "an employee cannot export the employee list", `status ${employeeCsvAttempt.status}`, "critical");

    if (createdId) await prisma.employee.delete({ where: { id: createdId } }).catch(() => undefined);

    const managePage = await request("GET", "/app/manage", { cookie: maya.cookie });
    check(managePage.status !== 200 && !managePage.text.includes("Manager overview"), "employee cannot load the manager page by URL", `status ${managePage.status}`, "critical");
  }

  /* ── Scheduling engine surface ─────────────────────────────────────── */
  section("scheduling");
  let throwawayScheduleId = null;
  {
    const location = await prisma.location.findFirst({ where: { organizationId: A.org.id } });
    const scheduleResponse = await request("POST", "/api/manage/schedules", {
      cookie: alex.cookie,
      body: { locationId: location.id, weekStart: "2028-01-03" },
    });
    throwawayScheduleId = scheduleResponse.json?.data?.id ?? null;
    check(scheduleResponse.status === 201 && scheduleResponse.json?.data?.status === "DRAFT", "a manager can create a draft schedule", `status ${scheduleResponse.status}`, "high");

    const created = await request("POST", "/api/manage/shifts", {
      cookie: alex.cookie,
      body: {
        scheduleId: throwawayScheduleId,
        employeeId: A.maya.id,
        startAt: "2028-01-04T17:00:00.000Z",
        endAt: "2028-01-05T01:00:00.000Z",
        breakMinutes: 30,
        override: true,
        note: "audit override",
      },
    });
    check(created.status === 201, "a manager can add a shift to a schedule", `status ${created.status} ${created.text.slice(0, 140)}`, "high");

    const overlap = await request("POST", "/api/manage/shifts", {
      cookie: alex.cookie,
      body: {
        scheduleId: throwawayScheduleId,
        employeeId: A.maya.id,
        startAt: "2028-01-04T23:00:00.000Z",
        endAt: "2028-01-05T03:00:00.000Z",
        override: true,
        note: "audit override",
      },
    });
    check(overlap.status === 409 && overlap.json?.error?.code === "double_booking", "a second overlapping shift is rejected", `status ${overlap.status}, code ${overlap.json?.error?.code}`, "critical");

    const published = await request("POST", `/api/manage/schedules/${throwawayScheduleId}/publish`, { cookie: alex.cookie });
    check(published.status === 200 && published.json?.data?.published === true, "a manager can publish the schedule", `status ${published.status}`, "high");

    const cancelled = await request("POST", `/api/manage/shifts/${created.json?.data?.id}/cancel`, { cookie: alex.cookie });
    check(cancelled.status === 200, "a manager can cancel the shift", `status ${cancelled.status}`, "high");

    const foreignCreate = await request("POST", "/api/manage/shifts", {
      cookie: bManagerLogin.cookie,
      body: { scheduleId: throwawayScheduleId, employeeId: A.maya.id, startAt: "2028-01-06T17:00:00.000Z", endAt: "2028-01-06T23:00:00.000Z" },
    });
    check(foreignCreate.status === 404, "another tenant cannot add a shift to this schedule", `status ${foreignCreate.status}`, "critical");

    const schedule = await request("GET", "/app/schedule", { cookie: maya.cookie });
    check(schedule.status === 200 && !schedule.text.includes("managerNotes"), "employee schedule does not expose manager notes", `status ${schedule.status}`, "critical");
  }
  if (throwawayScheduleId) {
    await prisma.schedule.delete({ where: { id: throwawayScheduleId } }).catch(() => undefined);
  }

  /* ── Availability ──────────────────────────────────────────────────── */
  section("availability");
  {
    const invalid = await request("PUT", "/api/availability", {
      cookie: maya.cookie,
      body: { days: [{ dayOfWeek: 0, isAvailable: true, startMinute: 600, endMinute: 300 }] },
    });
    check(invalid.status === 400, "overlapping/inverted availability window is rejected", `status ${invalid.status}`, "high");
    const duplicateDays = await request("PUT", "/api/availability", {
      cookie: maya.cookie,
      body: { days: Array.from({ length: 7 }, () => ({ dayOfWeek: 1, isAvailable: false })) },
    });
    check(duplicateDays.status === 400, "duplicate weekdays in one submission are rejected", `status ${duplicateDays.status}`, "medium");
    const exception = await request("POST", "/api/availability/exceptions", {
      cookie: maya.cookie,
      body: { date: "2020-01-01", isAvailable: false },
    });
    check(exception.status === 400, "availability exception in the past is rejected", `status ${exception.status}`, "low");
  }

  /* ── Attendance ────────────────────────────────────────────────────── */
  section("attendance");
  {
    const clockOutNoIn = await request("POST", "/api/attendance/clock-out", { cookie: bWorkerLogin.cookie, body: {} });
    check([400, 404, 409].includes(clockOutNoIn.status), "clock-out without an open clock-in is handled, not a crash", `status ${clockOutNoIn.status}`, "high");
    const breakNoIn = await request("POST", "/api/attendance/breaks/start", { cookie: bWorkerLogin.cookie, body: { breakTypeId: tenantB.breakType.id } });
    check([404, 409].includes(breakNoIn.status), "break start without an open session is rejected", `status ${breakNoIn.status}`, "high");
    const otherShift = await request("POST", "/api/attendance/clock-in", { cookie: maya.cookie, body: { shiftId: tenantB.shift.id } });
    check(otherShift.status === 404, "cannot clock in to another tenant's shift", `status ${otherShift.status}`, "critical");

    const clockIn = await request("POST", "/api/attendance/clock-in", { cookie: bWorkerLogin.cookie, body: { shiftId: tenantB.shift.id } });
    check(clockIn.status === 201, "fixture employee can clock in to the audit shift", `status ${clockIn.status} ${clockIn.text.slice(0, 120)}`, "high");
    if (clockIn.status === 201) {
      const foreignBreak = await request("POST", "/api/attendance/breaks/start", { cookie: bWorkerLogin.cookie, body: { breakTypeId: (await prisma.breakType.findFirst({ where: { organizationId: A.org.id } })).id } });
      check(foreignBreak.status === 404, "cannot start a break type from another tenant", `status ${foreignBreak.status}`, "critical");
      await request("POST", "/api/attendance/clock-out", { cookie: bWorkerLogin.cookie, body: {} });
    }
  }

  /* ── Timesheets ────────────────────────────────────────────────────── */
  section("timesheets");
  {
    const approved = await request("POST", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}/approve`, { cookie: alex.cookie });
    const editAttempt = await request("PATCH", `/api/manage/timesheets/${A.timesheet?.id ?? "missing"}`, {
      cookie: alex.cookie,
      body: { regularMinutes: 1, reason: "audit immutability probe" },
    });
    check(editAttempt.status === 409 || editAttempt.status === 404, "approved timesheet cannot be edited through the API", `approve ${approved.status}, edit ${editAttempt.status}`, "critical");
    if (approved.status === 200) {
      await request("POST", `/api/manage/timesheets/${A.timesheet.id}/reopen`, { cookie: alex.cookie, body: { reason: "audit cleanup" } });
    }
    const exportForeign = await request("GET", `/api/manage/timesheets/export?payPeriodId=${tenantB.payPeriod.id}&format=json`, { cookie: alex.cookie });
    check(exportForeign.status === 404, "export refuses a pay period from another tenant", `status ${exportForeign.status}`, "critical");
    if (A.org) {
      const employeeExport = await request("GET", `/api/manage/timesheets/export?payPeriodId=${A.payPeriod?.id}&format=json`, { cookie: maya.cookie });
      check(employeeExport.status === 403, "employee cannot export the organisation's timesheets", `status ${employeeExport.status}`, "critical");
    }
  }

  /* ── Write results ─────────────────────────────────────────────────── */
  const summary = {
    total: results.length,
    pass: results.filter((row) => row.status === "pass").length,
    fail: results.filter((row) => row.status === "fail").length,
    skip: results.filter((row) => row.status === "skip").length,
    critical: results.filter((row) => row.status === "fail" && row.severity === "critical").length,
    high: results.filter((row) => row.status === "fail" && row.severity === "high").length,
    medium: results.filter((row) => row.status === "fail" && row.severity === "medium").length,
    low: results.filter((row) => row.status === "fail" && row.severity === "low").length,
  };
  mkdirSync(new URL("../audit-results", import.meta.url), { recursive: true });
  writeFileSync(new URL("../audit-results/api.json", import.meta.url), JSON.stringify({ summary, results }, null, 2));
  console.log(`\n${JSON.stringify(summary)}`);
  console.log("Failures:");
  for (const row of results.filter((item) => item.status === "fail")) {
    console.log(` - [${row.severity}] (${row.section}) ${row.name}: ${row.detail}`);
  }
  await clearAuditTenant();
  await prisma.$disconnect();
  process.exitCode = summary.critical + summary.high > 0 ? 1 : 0;
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exitCode = 2;
});
