/*
 * Phase 15 follow-up audit — scheduling concurrency, double booking, employee
 * management and cross-tenant isolation for the new manager APIs.
 *
 * Expectations are derived from the phase requirements:
 *   - one employee cannot hold two overlapping scheduled shifts (even under a race)
 *   - publishing one schedule twice must publish once and notify once
 *   - two managers editing one shift must not overwrite each other
 *   - cancelling one shift twice must cancel once and notify once
 *   - a manager can only read and change their own organization's rows
 *
 * Run: node scripts/audit-scheduling.mjs   (seeded DB + running server)
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const envText = readFileSync(new URL("../.env", import.meta.url), "utf8");
for (const line of envText.split("\n")) {
  const match = /^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/.exec(line);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
}

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3001";
const prisma = new PrismaClient();
const PASSWORD = "Employee123!";
const results = [];

function check(condition, name, detail, severity = "high") {
  results.push({ status: condition ? "pass" : "fail", name, detail: detail ?? null, severity });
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
  return { status: response.status, text, json, headers: response.headers };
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

async function clear() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: "Audit Scheduling" } } });
  for (const org of orgs) await prisma.organization.delete({ where: { id: org.id } });
}

const MONDAY = "2027-03-01";
const DRAFT_MONDAY = "2027-03-08";

async function buildTenant(label, emailPrefix) {
  const org = await prisma.organization.create({
    data: { name: `Audit Scheduling ${label}`, timezone: "America/New_York" },
  });
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: `${label} Location`, timezone: "America/New_York" },
  });
  const department = await prisma.department.create({ data: { organizationId: org.id, name: `${label} Dept` } });
  const position = await prisma.position.create({ data: { organizationId: org.id, name: `${label} Role` } });
  await prisma.schedulingPolicy.create({
    data: {
      organizationId: org.id,
      availabilityEnforcement: "STRICT",
      allowOverride: true,
      requireOverrideNote: true,
      minimumRestMinutes: 0,
      maxWeeklyMinutes: 0,
    },
  });
  await prisma.attendancePolicy.create({ data: { organizationId: org.id } });
  const timeOffType = await prisma.timeOffType.create({ data: { organizationId: org.id, name: `${label} Leave` } });

  const published = await prisma.schedule.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      weekStart: new Date(`${MONDAY}T00:00:00.000Z`),
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
  });
  const draft = await prisma.schedule.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      weekStart: new Date(`${DRAFT_MONDAY}T00:00:00.000Z`),
      status: "DRAFT",
    },
  });

  async function person(code, role) {
    const email = `${emailPrefix}.${code.toLowerCase()}@audit.test`;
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
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        employeeId: employee.id,
        dayOfWeek,
        isAvailable: true,
        startMinute: 0,
        endMinute: 1440,
      })),
    });
    return { user, employee, email };
  }

  const manager = await person("MGR", "MANAGER");
  const worker = await person("EMP1", "EMPLOYEE");
  const worker2 = await person("EMP2", "EMPLOYEE");
  return { org, location, department, position, timeOffType, published, draft, manager, worker, worker2 };
}

async function main() {
  await clear();
  const A = await buildTenant("Alpha", "audit.sched.a");
  const B = await buildTenant("Beta", "audit.sched.b");

  const aManager = await login(A.manager.email);
  const aWorker = await login(A.worker.email);
  const bManager = await login(B.manager.email);
  if (!aManager || !aWorker || !bManager) throw new Error("fixture login failed");

  const shiftBody = (overrides = {}) => ({
    scheduleId: A.published.id,
    employeeId: A.worker.employee.id,
    startAt: "2027-03-02T14:00:00.000Z",
    endAt: "2027-03-02T22:00:00.000Z",
    breakMinutes: 30,
    ...overrides,
  });

  /* ── Authorization ─────────────────────────────────────────────────── */
  console.log("\n=== authorization ===");
  {
    const anon = await request("POST", "/api/manage/shifts", { body: shiftBody() });
    const employee = await request("POST", "/api/manage/shifts", { cookie: aWorker, body: shiftBody() });
    const employeeList = await request("GET", "/api/manage/employees", { cookie: aWorker });
    check(anon.status === 401, "anonymous shift creation is rejected", `status ${anon.status}`, "critical");
    check(employee.status === 403, "an employee cannot create a shift", `status ${employee.status}`, "critical");
    check(employeeList.status === 403, "an employee cannot list employees", `status ${employeeList.status}`, "critical");
  }

  /* ── Create, double booking and validation ─────────────────────────── */
  console.log("\n=== shift creation and double booking ===");
  let firstShiftId = null;
  {
    const created = await request("POST", "/api/manage/shifts", { cookie: aManager, body: shiftBody() });
    firstShiftId = created.json?.data?.id ?? null;
    check(created.status === 201, "a manager can create a published shift", `status ${created.status} ${created.text.slice(0, 160)}`, "critical");

    const notifications = await prisma.notification.count({
      where: { organizationId: A.org.id, type: "SHIFT_ASSIGNED", relatedEntityId: firstShiftId },
    });
    check(notifications === 1, "creating a published shift notifies the employee once", `SHIFT_ASSIGNED rows ${notifications}`, "high");

    const overlap = await request("POST", "/api/manage/shifts", {
      cookie: aManager,
      body: shiftBody({ startAt: "2027-03-02T20:00:00.000Z", endAt: "2027-03-03T02:00:00.000Z" }),
    });
    check(overlap.status === 409 && overlap.json?.error?.code === "double_booking", "a sequential overlap returns 409 double_booking", `status ${overlap.status}, code ${overlap.json?.error?.code}`, "critical");

    const adjacent = await request("POST", "/api/manage/shifts", {
      cookie: aManager,
      body: shiftBody({ startAt: "2027-03-02T22:00:00.000Z", endAt: "2027-03-03T02:00:00.000Z" }),
    });
    check(adjacent.status === 201, "a shift that starts when the previous one ends is allowed", `status ${adjacent.status}`, "medium");

    const inverted = await request("POST", "/api/manage/shifts", {
      cookie: aManager,
      body: shiftBody({ employeeId: A.worker2.employee.id, startAt: "2027-03-03T22:00:00.000Z", endAt: "2027-03-03T14:00:00.000Z" }),
    });
    const tooLong = await request("POST", "/api/manage/shifts", {
      cookie: aManager,
      body: shiftBody({ employeeId: A.worker2.employee.id, startAt: "2027-03-03T14:00:00.000Z", endAt: "2027-03-04T14:00:00.000Z" }),
    });
    check(inverted.status === 400, "a shift that ends before it starts is rejected", `status ${inverted.status}`, "high");
    check(tooLong.status === 400, "a shift longer than 16 hours is rejected", `status ${tooLong.status}`, "medium");

    // Bypass the API: the database itself must reject an overlap.
    let rejectedByDatabase = false;
    try {
      await prisma.shift.create({
        data: {
          organizationId: A.org.id,
          scheduleId: A.published.id,
          employeeId: A.worker.employee.id,
          locationId: A.location.id,
          businessDate: "2027-03-02",
          timezone: "America/New_York",
          startAt: new Date("2027-03-02T18:00:00.000Z"),
          endAt: new Date("2027-03-02T21:00:00.000Z"),
          status: "SCHEDULED",
          publishedAt: new Date(),
        },
      });
    } catch {
      rejectedByDatabase = true;
    }
    check(rejectedByDatabase, "the database rejects an overlapping shift written around the API", null, "critical");
  }

  /* ── Concurrent double booking ─────────────────────────────────────── */
  console.log("\n=== concurrent double booking ===");
  {
    const body = shiftBody({ startAt: "2027-03-04T14:00:00.000Z", endAt: "2027-03-04T22:00:00.000Z" });
    const responses = await Promise.all([
      request("POST", "/api/manage/shifts", { cookie: aManager, body }),
      request("POST", "/api/manage/shifts", { cookie: aManager, body }),
    ]);
    const created = responses.filter((row) => row.status === 201).length;
    const conflicts = responses.filter((row) => row.status === 409).length;
    const rows = await prisma.shift.count({
      where: {
        organizationId: A.org.id,
        employeeId: A.worker.employee.id,
        startAt: new Date("2027-03-04T14:00:00.000Z"),
      },
    });
    check(
      created === 1 && conflicts === 1 && rows === 1,
      "two simultaneous writes of one shift create exactly one row",
      `statuses ${responses.map((row) => row.status).join("/")}, rows ${rows}`,
      "critical",
    );
  }

  /* ── Availability enforcement ──────────────────────────────────────── */
  console.log("\n=== availability enforcement ===");
  {
    const day = "2027-03-05";
    await prisma.availabilityException.create({
      data: { employeeId: A.worker2.employee.id, date: day, isAvailable: false, note: "audit unavailable" },
    });
    const body = shiftBody({
      employeeId: A.worker2.employee.id,
      startAt: `${day}T14:00:00.000Z`,
      endAt: `${day}T22:00:00.000Z`,
    });
    const blocked = await request("POST", "/api/manage/shifts", { cookie: aManager, body });
    const override = await request("POST", "/api/manage/shifts", {
      cookie: aManager,
      body: { ...body, override: true, note: "audit override reason" },
    });
    const overrideRow = override.json?.data;
    check(
      blocked.status === 409 && blocked.json?.error?.code === "availability_conflict",
      "a shift against an unavailable day returns 409 availability_conflict",
      `status ${blocked.status}, code ${blocked.json?.error?.code}`,
      "critical",
    );
    check(
      override.status === 201 && overrideRow?.availabilityStatus === "OVERRIDDEN",
      "a manager override note allows the assignment and records OVERRIDDEN",
      `status ${override.status}, availability ${overrideRow?.availabilityStatus}`,
      "high",
    );
    await prisma.availabilityException.deleteMany({ where: { employeeId: A.worker2.employee.id } });
  }

  /* ── Lost update protection ────────────────────────────────────────── */
  console.log("\n=== lost update ===");
  {
    const current = await prisma.shift.findUniqueOrThrow({ where: { id: firstShiftId } });
    const [one, two] = await Promise.all([
      request("PATCH", `/api/manage/shifts/${firstShiftId}`, {
        cookie: aManager,
        body: { expectedRevision: current.revision, managerNotes: "writer one" },
      }),
      request("PATCH", `/api/manage/shifts/${firstShiftId}`, {
        cookie: aManager,
        body: { expectedRevision: current.revision, managerNotes: "writer two" },
      }),
    ]);
    const after = await prisma.shift.findUniqueOrThrow({ where: { id: firstShiftId } });
    const winners = [one, two].filter((row) => row.status === 200);
    const winnerNote = winners[0]?.json?.data?.managerNotes;
    check(
      winners.length === 1 &&
        [one, two].filter((row) => row.status === 409).length === 1 &&
        after.revision === current.revision + 1 &&
        after.managerNotes === winnerNote,
      "two edits from one revision cannot overwrite each other",
      `statuses ${one.status}/${two.status}, revision ${current.revision} -> ${after.revision}, note "${after.managerNotes}"`,
      "critical",
    );
  }

  /* ── Publish race and idempotency ──────────────────────────────────── */
  console.log("\n=== publish race ===");
  {
    const times = [
      ["2027-03-09T14:00:00.000Z", "2027-03-09T22:00:00.000Z"],
      ["2027-03-10T14:00:00.000Z", "2027-03-10T22:00:00.000Z"],
      ["2027-03-11T14:00:00.000Z", "2027-03-11T22:00:00.000Z"],
    ];
    for (const [startAt, endAt] of times) {
      const created = await request("POST", "/api/manage/shifts", {
        cookie: aManager,
        body: shiftBody({ scheduleId: A.draft.id, employeeId: A.worker2.employee.id, startAt, endAt }),
      });
      if (created.status !== 201) throw new Error(`draft shift create failed: ${created.status} ${created.text.slice(0, 200)}`);
    }
    const before = await prisma.notification.count({
      where: { organizationId: A.org.id, type: "SCHEDULE_PUBLISHED" },
    });
    const responses = await Promise.all([
      request("POST", `/api/manage/schedules/${A.draft.id}/publish`, { cookie: aManager }),
      request("POST", `/api/manage/schedules/${A.draft.id}/publish`, { cookie: aManager }),
      request("POST", `/api/manage/schedules/${A.draft.id}/publish`, { cookie: aManager }),
    ]);
    const published = responses.filter((row) => row.json?.data?.published === true).length;
    const already = responses.filter((row) => row.json?.data?.alreadyPublished === true).length;
    const after = await prisma.notification.count({
      where: { organizationId: A.org.id, type: "SCHEDULE_PUBLISHED" },
    });
    const schedule = await prisma.schedule.findUniqueOrThrow({ where: { id: A.draft.id } });
    const unpublishedShifts = await prisma.shift.count({
      where: { scheduleId: A.draft.id, publishedAt: null },
    });
    check(
      published === 1 && already === 2 && after - before === times.length && schedule.status === "PUBLISHED" && unpublishedShifts === 0,
      "three simultaneous publishes publish once and send one notification per shift",
      `published ${published}, already ${already}, notifications +${after - before}, status ${schedule.status}, unpublished shifts ${unpublishedShifts}`,
      "critical",
    );

    const repeat = await request("POST", `/api/manage/schedules/${A.draft.id}/publish`, { cookie: aManager });
    const repeatNotifications = await prisma.notification.count({
      where: { organizationId: A.org.id, type: "SCHEDULE_PUBLISHED" },
    });
    check(
      repeat.status === 200 && repeat.json?.data?.published === false && repeatNotifications === after,
      "publishing a published schedule again sends no new notifications",
      `status ${repeat.status}, notifications ${after} -> ${repeatNotifications}`,
      "high",
    );
  }

  /* ── Cancel race with an open swap ─────────────────────────────────── */
  console.log("\n=== cancel race ===");
  {
    const created = await request("POST", "/api/manage/shifts", {
      cookie: aManager,
      body: shiftBody({ startAt: "2027-03-12T14:00:00.000Z", endAt: "2027-03-12T22:00:00.000Z" }),
    });
    const shiftId = created.json?.data?.id;
    check(created.status === 201, "a shift is created for the cancel test", `status ${created.status}`, "high");
    const offer = await request("POST", "/api/swaps", {
      cookie: aWorker,
      body: { shiftId, requestType: "GIVE_AWAY" },
    });
    const responses = await Promise.all([
      request("POST", `/api/manage/shifts/${shiftId}/cancel`, { cookie: aManager }),
      request("POST", `/api/manage/shifts/${shiftId}/cancel`, { cookie: bManager }),
    ]);
    const winners = responses.filter((row) => row.status === 200).length;
    const row = await prisma.shift.findUniqueOrThrow({ where: { id: shiftId } });
    const notifications = await prisma.notification.count({
      where: { organizationId: A.org.id, type: "SHIFT_CANCELLED", relatedEntityId: shiftId },
    });
    const swap = offer.json?.data?.id
      ? await prisma.shiftSwapRequest.findUnique({ where: { id: offer.json.data.id } })
      : null;
    check(
      winners === 1 && row.status === "CANCELLED" && notifications === 1,
      "two simultaneous cancels cancel once and notify once",
      `statuses ${responses.map((entry) => entry.status).join("/")}, shift ${row.status}, notifications ${notifications}`,
      "high",
    );
    check(
      offer.status === 201 && swap?.status === "CANCELLED",
      "an open swap request for a cancelled shift is closed",
      `offer ${offer.status}, swap ${swap?.status}`,
      "high",
    );
  }

  /* ── Employee management and tenant isolation ──────────────────────── */
  console.log("\n=== employee management isolation ===");
  let createdEmployeeId = null;
  {
    const list = await request("GET", "/api/manage/employees?perPage=100", { cookie: aManager });
    const rows = list.json?.data?.rows ?? [];
    check(
      list.status === 200 && rows.length >= 3 && rows.every((row) => row.employeeCode.startsWith("MGR") || row.employeeCode.startsWith("EMP")),
      "manager employee list returns only this organization's employees",
      `status ${list.status}, rows ${rows.length}`,
      "critical",
    );

    const created = await request("POST", "/api/manage/employees", {
      cookie: aManager,
      body: {
        employeeCode: "NEW-1",
        firstName: "Nora",
        lastName: "New",
        email: "nora.new@audit.test",
        employmentType: "PART_TIME",
        status: "ACTIVE",
        primaryLocationId: A.location.id,
        departmentId: A.department.id,
        positionId: A.position.id,
      },
    });
    createdEmployeeId = created.json?.data?.id ?? null;
    check(created.status === 201, "a manager can create an employee", `status ${created.status} ${created.text.slice(0, 140)}`, "critical");

    const duplicate = await request("POST", "/api/manage/employees", {
      cookie: aManager,
      body: { employeeCode: "NEW-1", firstName: "Dup", lastName: "Code" },
    });
    check(duplicate.status === 409, "a duplicate employee code is rejected", `status ${duplicate.status}`, "high");

    const updated = await request("PATCH", `/api/manage/employees/${createdEmployeeId}`, {
      cookie: aManager,
      body: { employmentType: "FULL_TIME", status: "ON_LEAVE" },
    });
    const row = await prisma.employee.findUnique({ where: { id: createdEmployeeId } });
    check(
      updated.status === 200 && row?.employmentType === "FULL_TIME" && row?.status === "ON_LEAVE",
      "a manager can edit an employee",
      `status ${updated.status}, saved ${row?.employmentType}/${row?.status}`,
      "high",
    );

    const foreignRead = await request("GET", `/api/manage/employees/${A.manager.employee.id}`, { cookie: bManager });
    const foreignUpdate = await request("PATCH", `/api/manage/employees/${createdEmployeeId}`, {
      cookie: bManager,
      body: { firstName: "Hijacked" },
    });
    const foreignList = await request("GET", "/api/manage/employees?perPage=100", { cookie: bManager });
    const foreignCsv = await request("GET", "/api/manage/employees/export", { cookie: bManager });
    check(foreignRead.status === 404, "another tenant cannot read an employee by id", `status ${foreignRead.status}`, "critical");
    check(foreignUpdate.status === 404, "another tenant cannot edit an employee by id", `status ${foreignUpdate.status}`, "critical");
    check(
      !JSON.stringify(foreignList.json ?? {}).includes("NEW-1") && !foreignCsv.text.includes("NEW-1"),
      "another tenant's employee list and CSV export exclude this employee",
      `list status ${foreignList.status}, csv rows header ${foreignCsv.headers.get("x-row-count")}`,
      "critical",
    );

    const ownCsv = await request("GET", "/api/manage/employees/export", { cookie: aManager });
    const csvRows = Number(ownCsv.headers.get("x-row-count") ?? 0);
    const orgCount = await prisma.employee.count({ where: { organizationId: A.org.id } });
    check(
      ownCsv.status === 200 &&
        ownCsv.text.startsWith("employee_code,first_name") &&
        csvRows === orgCount &&
        ownCsv.text.includes("NEW-1") &&
        !ownCsv.text.includes("Audit Scheduling Beta"),
      "CSV export contains exactly this organization's employees",
      `status ${ownCsv.status}, rows ${csvRows}, db ${orgCount}`,
      "high",
    );
  }

  /* ── Cross-tenant scheduling by id ─────────────────────────────────── */
  console.log("\n=== cross-tenant scheduling by id ===");
  {
    const create = await request("POST", "/api/manage/shifts", {
      cookie: bManager,
      body: { ...shiftBody(), scheduleId: A.published.id },
    });
    const patch = await request("PATCH", `/api/manage/shifts/${firstShiftId}`, {
      cookie: bManager,
      body: { managerNotes: "foreign edit" },
    });
    const publish = await request("POST", `/api/manage/schedules/${A.draft.id}/publish`, { cookie: bManager });
    const cancel = await request("POST", `/api/manage/shifts/${firstShiftId}/cancel`, { cookie: bManager });
    check(create.status === 404, "another tenant cannot create a shift in this schedule", `status ${create.status}`, "critical");
    check(patch.status === 404, "another tenant cannot edit this shift", `status ${patch.status}`, "critical");
    check(publish.status === 404, "another tenant cannot publish this schedule", `status ${publish.status}`, "critical");
    check(cancel.status === 404, "another tenant cannot cancel this shift", `status ${cancel.status}`, "critical");

    const foreignNotifications = await prisma.notification.count({
      where: { organizationId: B.org.id, type: { in: ["SHIFT_ASSIGNED", "SCHEDULE_PUBLISHED", "SHIFT_CANCELLED", "SHIFT_CHANGED"] } },
    });
    check(foreignNotifications === 0, "no shift notification leaked to the other tenant", `rows ${foreignNotifications}`, "critical");
  }

  /* ── Summary ───────────────────────────────────────────────────────── */
  const summary = {
    total: results.length,
    pass: results.filter((row) => row.status === "pass").length,
    fail: results.filter((row) => row.status === "fail").length,
    critical: results.filter((row) => row.status === "fail" && row.severity === "critical").length,
  };
  mkdirSync(new URL("../audit-results", import.meta.url), { recursive: true });
  writeFileSync(
    new URL("../audit-results/scheduling.json", import.meta.url),
    JSON.stringify({ summary, results }, null, 2),
  );
  console.log(`\n${JSON.stringify(summary)}`);
  for (const row of results.filter((entry) => entry.status === "fail")) {
    console.log(` - [${row.severity}] ${row.name}: ${row.detail}`);
  }
  await clear();
  await prisma.$disconnect();
  process.exitCode = summary.fail > 0 ? 1 : 0;
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exitCode = 2;
});
