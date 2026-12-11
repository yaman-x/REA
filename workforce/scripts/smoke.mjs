/**
 * End-to-end API smoke test against a running dev server.
 *
 *   npm run dev            # in another terminal
 *   node scripts/smoke.mjs
 *
 * Verifies authentication, employee authorization isolation, request
 * workflows and that restricted fields stay locked.
 */
import { PrismaClient } from "@prisma/client";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const prisma = new PrismaClient();

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function jarFrom(response) {
  const cookies = response.headers.getSetCookie?.() ?? [];
  const session = cookies.find((cookie) => cookie.startsWith("wf_session="));
  return session ? session.split(";")[0] : null;
}

async function login(email, password = "Employee123!") {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return { response, cookie: jarFrom(response) };
}

async function api(cookie, path, init = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...(init.headers ?? {}),
    },
    redirect: "manual",
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function main() {
  console.log(`\nSmoke testing ${BASE}\n`);

  console.log("Authentication");
  const anonymous = await fetch(`${BASE}/app`, { redirect: "manual" });
  check(
    "unauthenticated /app redirects to /login",
    anonymous.status >= 300 && anonymous.status < 400 && (anonymous.headers.get("location") ?? "").includes("/login"),
    `status ${anonymous.status}`,
  );

  const wrong = await login("maya.chen@rea-demo.test", "wrong-password");
  check("wrong password is rejected with 401", wrong.response.status === 401, `status ${wrong.response.status}`);

  const maya = await login("maya.chen@rea-demo.test");
  check("valid credentials return a session cookie", Boolean(maya.cookie) && maya.response.status === 200);

  const dashboard = await fetch(`${BASE}/app`, { headers: { cookie: maya.cookie }, redirect: "manual" });
  const dashboardHtml = await dashboard.text();
  check("authenticated dashboard renders", dashboard.status === 200);
  check("dashboard shows the signed-in employee", dashboardHtml.includes("Maya"));
  check("dashboard shows schedule sections", dashboardHtml.includes("This week") && dashboardHtml.includes("Upcoming shifts"));

  const unauthApi = await api(null, "/api/time-off", {
    method: "POST",
    body: JSON.stringify({ typeId: "x", startDate: "2027-01-01", endDate: "2027-01-02" }),
  });
  check("API mutations reject anonymous callers", unauthApi.status === 401, `status ${unauthApi.status}`);

  console.log("\nEmployee isolation");
  const mayaEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1001" } });
  const luisEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1002" } });
  const otherShift = await prisma.shift.findFirst({
    where: { employeeId: luisEmployee.id, startAt: { gt: new Date() } },
    orderBy: { startAt: "asc" },
  });

  const foreignShift = await fetch(`${BASE}/app/shifts/${otherShift.id}`, {
    headers: { cookie: maya.cookie },
    redirect: "manual",
  });
  check("another employee's shift is not reachable", foreignShift.status === 404, `status ${foreignShift.status}`);

  const ownShift = await prisma.shift.findFirst({
    where: { employeeId: mayaEmployee.id, managerNotes: { not: null } },
  });
  const ownShiftPage = await fetch(`${BASE}/app/shifts/${ownShift.id}`, { headers: { cookie: maya.cookie } });
  const ownShiftHtml = await ownShiftPage.text();
  check("own shift detail renders", ownShiftPage.status === 200);
  check(
    "internal manager notes are never exposed",
    ownShiftHtml.includes(ownShift.businessDate) && !ownShiftHtml.includes("night crew"),
  );

  const otherAnnouncement = await prisma.announcement.findFirst({ where: { locationId: { not: null } } });
  check("location-scoped announcement exists in seed", Boolean(otherAnnouncement));

  console.log("\nTime-off workflow");
  const types = await api(maya.cookie, "/api/time-off", {
    method: "POST",
    body: JSON.stringify({ typeId: "irrelevant" }),
  });
  check("invalid request type is rejected", types.status === 400, `status ${types.status}`);

  const type = await prisma.timeOffType.findFirst({ where: { name: "Personal" } });
  const futureStart = new Date(Date.now() + 1000 * 60 * 60 * 24 * 60).toISOString().slice(0, 10);
  const created = await api(maya.cookie, "/api/time-off", {
    method: "POST",
    body: JSON.stringify({
      typeId: type.id,
      startDate: futureStart,
      endDate: futureStart,
      note: "Smoke test request",
    }),
  });
  check("employee can create a time-off request", created.status === 201, `status ${created.status}`);

  const duplicate = await api(maya.cookie, "/api/time-off", {
    method: "POST",
    body: JSON.stringify({
      typeId: type.id,
      startDate: futureStart,
      endDate: futureStart,
    }),
  });
  check("overlapping request is rejected", duplicate.status === 409, `status ${duplicate.status}`);

  const cancel = await api(maya.cookie, `/api/time-off/${created.body?.data?.id}/cancel`, { method: "POST", body: "{}" });
  check("pending request can be cancelled", cancel.status === 200 && cancel.body?.data?.status === "CANCELLED");

  const cancelAgain = await api(maya.cookie, `/api/time-off/${created.body?.data?.id}/cancel`, {
    method: "POST",
    body: "{}",
  });
  check("cancelling twice is rejected", cancelAgain.status === 409, `status ${cancelAgain.status}`);

  const luisRequest = await prisma.timeOffRequest.findFirst({ where: { employeeId: luisEmployee.id, status: "PENDING" } });
  const foreignCancel = await api(maya.cookie, `/api/time-off/${luisRequest.id}/cancel`, { method: "POST", body: "{}" });
  check("cannot cancel another employee's request", foreignCancel.status === 404, `status ${foreignCancel.status}`);

  console.log("\nSwap workflow — employee");
  const ninaEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1005" } });
  const omarEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1006" } });
  const priyaEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1003" } });
  const sofiaEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1007" } });
  const devonEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1004" } });

  const nina = await login("nina.patel@rea-demo.test");
  const omar = await login("omar.haddad@rea-demo.test");
  const priya = await login("priya.raman@rea-demo.test");
  const alexSwap = await login("alex.rivera@rea-demo.test");

  const directRequest = await prisma.shiftSwapRequest.findFirst({
    where: { requestType: "DIRECT_EXCHANGE", status: "PENDING" },
  });
  const openRequest = await prisma.shiftSwapRequest.findFirst({
    where: { requestType: "GIVE_AWAY", status: "PENDING", replacementEmployeeId: null },
  });
  const acceptedRequest = await prisma.shiftSwapRequest.findFirst({ where: { status: "ACCEPTED" } });

  const luisShift = await prisma.shift.findFirst({
    where: { employeeId: luisEmployee.id, startAt: { gt: new Date() }, status: "SCHEDULED" },
    orderBy: { startAt: "asc" },
  });
  const foreignShiftAttempt = await api(maya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({ shiftId: luisShift.id, requestType: "GIVE_AWAY" }),
  });
  check(
    "employee cannot offer another employee's shift",
    foreignShiftAttempt.status === 404 && foreignShiftAttempt.body?.error?.code === "not_found",
    `status ${foreignShiftAttempt.status}`,
  );

  const selfRespond = await api(maya.cookie, `/api/swaps/${directRequest.id}/respond`, {
    method: "POST",
    body: JSON.stringify({ action: "accept" }),
  });
  check("employee cannot respond to their own request", selfRespond.status === 409, `status ${selfRespond.status}`);

  // Pick the latest upcoming Priya shift: Sofia works Tuesday/Thursday, so a
  // Friday evening shift is free of overlap and still passes rest rules.
  const priyaShift = await prisma.shift.findFirst({
    where: { employeeId: priyaEmployee.id, status: "SCHEDULED", startAt: { gt: new Date() } },
    orderBy: { startAt: "desc" },
  });
  const createdGiveAway = await api(priya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({
      shiftId: priyaShift.id,
      requestType: "GIVE_AWAY",
      replacementEmployeeId: sofiaEmployee.id,
      note: "Smoke test give-away.",
    }),
  });
  check("employee creates a valid targeted give-away", createdGiveAway.status === 201, `status ${createdGiveAway.status}`);

  // A shift that already has an open swap request must not be reused here:
  // the eligibility probe needs a clean shift, or it fails on duplicate_request
  // before the position/location rule is reached.
  const busyShiftIds = (
    await prisma.shiftSwapRequest.findMany({
      where: { status: { in: ["PENDING", "ACCEPTED"] } },
      select: { shiftId: true },
    })
  )
    .map((row) => row.shiftId)
    .concat(priyaShift.id);
  const priyaSecondShift = await prisma.shift.findFirst({
    where: {
      employeeId: priyaEmployee.id,
      status: "SCHEDULED",
      startAt: { gt: new Date() },
      id: { notIn: busyShiftIds },
    },
    orderBy: { startAt: "asc" },
  });
  const wrongPosition = await api(priya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({
      shiftId: priyaSecondShift.id,
      requestType: "GIVE_AWAY",
      replacementEmployeeId: devonEmployee.id,
    }),
  });
  check(
    "position and location eligibility blocks an ineligible colleague",
    wrongPosition.status === 409 &&
      wrongPosition.body?.error?.code === "swap_invalid" &&
      Array.isArray(wrongPosition.body?.error?.details?.conflicts),
    `status ${wrongPosition.status}, code ${wrongPosition.body?.error?.code}, message ${wrongPosition.body?.error?.message}`,
  );

  console.log("\nSwap workflow — acceptance and real reassignment");
  const directBefore = await prisma.shift.findUnique({ where: { id: directRequest.shiftId } });
  const exchangeBefore = await prisma.shift.findUnique({ where: { id: directRequest.exchangeShiftId } });

  const ninaAccepts = await api(nina.cookie, `/api/swaps/${directRequest.id}/respond`, {
    method: "POST",
    body: JSON.stringify({ action: "accept" }),
  });
  check("replacement employee accepts the direct exchange", ninaAccepts.status === 200, `status ${ninaAccepts.status}`);

  const notReassignedYet = await prisma.shift.findUnique({ where: { id: directRequest.shiftId } });
  check(
    "acceptance alone does not reassign the shift",
    notReassignedYet.employeeId === mayaEmployee.id,
  );

  const approveDirect = await api(alexSwap.cookie, `/api/manage/swaps/${directRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve", note: "Approved by smoke test." }),
  });
  check(
    "manager approves the direct exchange",
    approveDirect.status === 200 && approveDirect.body?.data?.status === "APPROVED",
    `status ${approveDirect.status}`,
  );

  const directAfter = await prisma.shift.findUnique({ where: { id: directRequest.shiftId } });
  const exchangeAfter = await prisma.shift.findUnique({ where: { id: directRequest.exchangeShiftId } });
  check(
    "both shifts changed hands atomically",
    directAfter.employeeId === ninaEmployee.id && exchangeAfter.employeeId === mayaEmployee.id,
  );
  check(
    "both shifts keep a higher revision",
    directAfter.revision === directBefore.revision + 1 && exchangeAfter.revision === exchangeBefore.revision + 1,
  );
  const directHistory = await prisma.shiftAssignmentHistory.findMany({
    where: { swapRequestId: directRequest.id },
  });
  check(
    "audit history preserves both original assignments",
    directHistory.length === 2 &&
      directHistory.some((row) => row.previousEmployeeId === mayaEmployee.id) &&
      directHistory.some((row) => row.previousEmployeeId === ninaEmployee.id),
  );
  const directEvents = await prisma.shiftSwapEvent.findMany({ where: { requestId: directRequest.id } });
  check(
    "request records acceptance and approval events",
    directEvents.some((row) => row.action === "ACCEPTED") &&
      directEvents.some((row) => row.action === "APPROVED"),
  );

  const approveAgain = await api(alexSwap.cookie, `/api/manage/swaps/${directRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check(
    "a completed request cannot be approved twice",
    approveAgain.status === 409 && approveAgain.body?.error?.code === "already_processed",
    `status ${approveAgain.status}`,
  );

  const openBefore = await prisma.shift.findUnique({ where: { id: openRequest.shiftId } });
  const claim = await api(omar.cookie, `/api/swaps/${openRequest.id}/respond`, {
    method: "POST",
    body: JSON.stringify({ action: "accept" }),
  });
  check("eligible colleague claims an open give-away", claim.status === 200, `status ${claim.status}`);
  const approveOpen = await api(alexSwap.cookie, `/api/manage/swaps/${openRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve", note: "Covered." }),
  });
  const openAfter = await prisma.shift.findUnique({ where: { id: openRequest.shiftId } });
  check(
    "give-away approval moves the shift to the claimant",
    approveOpen.status === 200 && openAfter.employeeId === omarEmployee.id && openBefore.employeeId !== omarEmployee.id,
    `status ${approveOpen.status}`,
  );

  const acceptedShiftBefore = await prisma.shift.findUnique({ where: { id: acceptedRequest.shiftId } });
  const approveAccepted = await api(alexSwap.cookie, `/api/manage/swaps/${acceptedRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve", note: "Cover approved." }),
  });
  const acceptedShiftAfter = await prisma.shift.findUnique({ where: { id: acceptedRequest.shiftId } });
  check(
    "seeded accepted request reassigns on approval",
    approveAccepted.status === 200 &&
      acceptedShiftAfter.employeeId === acceptedRequest.replacementEmployeeId &&
      acceptedShiftAfter.employeeId !== acceptedShiftBefore.employeeId,
    `status ${approveAccepted.status}`,
  );

  const reject = await api(alexSwap.cookie, `/api/manage/swaps/${createdGiveAway.body?.data?.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "reject", note: "Staffing changed." }),
  });
  const rejectedShift = await prisma.shift.findUnique({ where: { id: priyaShift.id } });
  check(
    "manager rejection leaves the assignment unchanged",
    reject.status === 200 && rejectedShift.employeeId === priyaEmployee.id,
    `status ${reject.status}`,
  );

  // Pick the earliest upcoming Maya shift that actually passes every rule for
  // Nina. The seed contains an overnight shift that Nina's availability does
  // not cover, so a fixed "first shift" would make this check time-dependent.
  const mayaUpcoming = await prisma.shift.findMany({
    where: { employeeId: mayaEmployee.id, status: "SCHEDULED", startAt: { gt: new Date() } },
    orderBy: { startAt: "asc" },
    take: 10,
  });
  let mayaMonday = mayaUpcoming[0];
  let cancellable = null;
  for (const candidate of mayaUpcoming) {
    const attempt = await api(maya.cookie, "/api/swaps", {
      method: "POST",
      body: JSON.stringify({
        shiftId: candidate.id,
        requestType: "GIVE_AWAY",
        replacementEmployeeId: ninaEmployee.id,
        note: "Cancel me.",
      }),
    });
    if (attempt.status === 201) {
      mayaMonday = candidate;
      cancellable = attempt;
      break;
    }
  }
  const cancelRequest = await api(maya.cookie, `/api/swaps/${cancellable.body?.data?.id}/cancel`, {
    method: "POST",
  });
  check("requester can cancel a pending request", cancelRequest.status === 200, `status ${cancelRequest.status}`);

  console.log("\nSwap workflow — validation and rollback");
  const overlappingShift = await prisma.shift.create({
    data: {
      organizationId: mayaEmployee.organizationId,
      scheduleId: mayaMonday.scheduleId,
      employeeId: ninaEmployee.id,
      locationId: mayaMonday.locationId,
      departmentId: mayaMonday.departmentId,
      positionId: mayaMonday.positionId,
      businessDate: mayaMonday.businessDate,
      timezone: mayaMonday.timezone,
      startAt: new Date(mayaMonday.startAt.getTime() + 60 * 60 * 1000),
      endAt: new Date(mayaMonday.endAt.getTime() - 60 * 60 * 1000),
      status: "SCHEDULED",
      publishedAt: new Date(),
      revision: 1,
    },
  });
  const overlapAttempt = await api(maya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({ shiftId: mayaMonday.id, requestType: "GIVE_AWAY", replacementEmployeeId: ninaEmployee.id }),
  });
  check(
    "overlapping assignment blocks the request",
    overlapAttempt.status === 409 &&
      overlapAttempt.body?.error?.details?.conflicts?.some((row) => row.code === "OVERLAP"),
    `status ${overlapAttempt.status}`,
  );
  await prisma.shift.delete({ where: { id: overlappingShift.id } });

  const restShift = await prisma.shift.create({
    data: {
      organizationId: mayaEmployee.organizationId,
      scheduleId: mayaMonday.scheduleId,
      employeeId: ninaEmployee.id,
      locationId: mayaMonday.locationId,
      departmentId: mayaMonday.departmentId,
      positionId: mayaMonday.positionId,
      businessDate: mayaMonday.businessDate,
      timezone: mayaMonday.timezone,
      startAt: new Date(mayaMonday.endAt.getTime() + 30 * 60 * 1000),
      endAt: new Date(mayaMonday.endAt.getTime() + 4 * 60 * 60 * 1000),
      status: "SCHEDULED",
      publishedAt: new Date(),
      revision: 1,
    },
  });
  const restAttempt = await api(maya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({ shiftId: mayaMonday.id, requestType: "GIVE_AWAY", replacementEmployeeId: ninaEmployee.id }),
  });
  check(
    "rest-period rule blocks the request",
    restAttempt.status === 409 &&
      restAttempt.body?.error?.details?.conflicts?.some((row) => row.code === "REST_PERIOD"),
    `status ${restAttempt.status}`,
  );
  await prisma.shift.delete({ where: { id: restShift.id } });

  const rollbackRequest = await api(maya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({ shiftId: mayaMonday.id, requestType: "GIVE_AWAY", replacementEmployeeId: ninaEmployee.id }),
  });
  const rollbackAccept = await api(nina.cookie, `/api/swaps/${rollbackRequest.body?.data?.id}/respond`, {
    method: "POST",
    body: JSON.stringify({ action: "accept" }),
  });
  check("replacement accepts the rollback fixture", rollbackAccept.status === 200, `status ${rollbackAccept.status}`);

  await prisma.availability.updateMany({
    where: { employeeId: ninaEmployee.id, dayOfWeek: new Date(mayaMonday.startAt).getUTCDay() },
    data: { isAvailable: false, startMinute: null, endMinute: null },
  });
  const failedApproval = await api(alexSwap.cookie, `/api/manage/swaps/${rollbackRequest.body?.data?.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  const afterFailed = await prisma.shift.findUnique({ where: { id: mayaMonday.id } });
  const afterFailedRequest = await prisma.shiftSwapRequest.findUnique({
    where: { id: rollbackRequest.body?.data?.id },
  });
  check(
    "failed validation rolls back the whole approval",
    failedApproval.status === 409 &&
      failedApproval.body?.error?.code === "swap_invalid" &&
      afterFailed.employeeId === mayaEmployee.id &&
      afterFailedRequest.status === "ACCEPTED",
    `status ${failedApproval.status}`,
  );
  await prisma.availability.updateMany({
    where: { employeeId: ninaEmployee.id, dayOfWeek: new Date(mayaMonday.startAt).getUTCDay() },
    data: { isAvailable: true, startMinute: 600, endMinute: 1380 },
  });

  const maxHours = await api(alexSwap.cookie, "/api/manage/settings", {
    method: "PATCH",
    body: JSON.stringify({ maxWeeklyMinutes: 60 }),
  });
  const maxHoursApproval = await api(alexSwap.cookie, `/api/manage/swaps/${rollbackRequest.body?.data?.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check(
    "weekly hour cap blocks approval",
    maxHours.status === 200 &&
      maxHoursApproval.status === 409 &&
      maxHoursApproval.body?.error?.details?.conflicts?.some((row) => row.code === "MAX_HOURS"),
    `status ${maxHoursApproval.status}`,
  );
  await api(alexSwap.cookie, "/api/manage/settings", {
    method: "PATCH",
    body: JSON.stringify({ maxWeeklyMinutes: 0 }),
  });
  const retryApproval = await api(alexSwap.cookie, `/api/manage/swaps/${rollbackRequest.body?.data?.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check(
    "approval succeeds after the conflict is removed",
    retryApproval.status === 200 &&
      (await prisma.shift.findUnique({ where: { id: mayaMonday.id } })).employeeId === ninaEmployee.id,
    `status ${retryApproval.status}`,
  );

  const cancelledShift = await prisma.shift.findFirst({
    where: { employeeId: mayaEmployee.id, status: "SCHEDULED", startAt: { gt: new Date() } },
    orderBy: { startAt: "desc" },
  });
  await prisma.shift.update({ where: { id: cancelledShift.id }, data: { status: "CANCELLED" } });
  const cancelledAttempt = await api(maya.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({ shiftId: cancelledShift.id, requestType: "GIVE_AWAY" }),
  });
  check(
    "cancelled shift cannot be offered",
    cancelledAttempt.status === 409 && cancelledAttempt.body?.error?.code === "shift_cancelled",
    `status ${cancelledAttempt.status}`,
  );
  await prisma.shift.update({ where: { id: cancelledShift.id }, data: { status: "SCHEDULED" } });

  console.log("\nSwap workflow — manager replacement and security");
  const replacementShift = await prisma.shift.findUnique({ where: { id: priyaShift.id } });
  const managerReplace = await api(alexSwap.cookie, "/api/manage/swaps/replace", {
    method: "POST",
    body: JSON.stringify({
      shiftId: replacementShift.id,
      replacementEmployeeId: sofiaEmployee.id,
      note: "Manager covered the shift.",
    }),
  });
  const replacedRow = await prisma.shift.findUnique({ where: { id: replacementShift.id } });
  check(
    "manager-assisted replacement reassigns the shift",
    managerReplace.status === 201 && replacedRow.employeeId === sofiaEmployee.id,
    `status ${managerReplace.status}`,
  );
  const replacementHistory = await prisma.shiftAssignmentHistory.findFirst({
    where: { shiftId: replacementShift.id, swapRequestId: managerReplace.body?.data?.requestId },
  });
  check("manager replacement writes audit history", Boolean(replacementHistory));

  const alexEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1000" } });
  const selfReviewShift = await prisma.shift.findFirst({
    where: {
      employeeId: mayaEmployee.id,
      status: "SCHEDULED",
      startAt: { gt: new Date() },
      swapOffers: { none: { status: { in: ["PENDING", "ACCEPTED"] } } },
    },
    orderBy: { startAt: "asc" },
  });
  await prisma.shift.update({ where: { id: selfReviewShift.id }, data: { employeeId: alexEmployee.id } });
  const managerOwnRequest = await api(alexSwap.cookie, "/api/swaps", {
    method: "POST",
    body: JSON.stringify({ shiftId: selfReviewShift.id, requestType: "GIVE_AWAY" }),
  });
  const selfApproval = await api(alexSwap.cookie, `/api/manage/swaps/${managerOwnRequest.body?.data?.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check(
    "manager cannot approve their own swap request",
    selfApproval.status === 409 && selfApproval.body?.error?.code === "self_review",
    `status ${selfApproval.status}`,
  );
  await api(alexSwap.cookie, `/api/swaps/${managerOwnRequest.body?.data?.id}/cancel`, { method: "POST" });
  await prisma.shift.update({ where: { id: selfReviewShift.id }, data: { employeeId: mayaEmployee.id } });

  const employeeApprovalAttempt = await api(maya.cookie, `/api/manage/swaps/${directRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check(
    "employee cannot use the manager approval API",
    employeeApprovalAttempt.status === 403,
    `status ${employeeApprovalAttempt.status}`,
  );

  const managerSwapPage = await fetch(`${BASE}/app/manage/swaps`, {
    headers: { cookie: alexSwap.cookie },
    redirect: "manual",
  });
  const managerSwapHtml = await managerSwapPage.text();
  check("manager shift-swap page renders", managerSwapPage.status === 200 && managerSwapHtml.includes("Shift swaps"));
  check("manager swap filters render", managerSwapHtml.includes("Awaiting manager") && managerSwapHtml.includes("Department"));

  const employeeSwapPage = await fetch(`${BASE}/app/swaps`, { headers: { cookie: maya.cookie } });
  const employeeSwapHtml = await employeeSwapPage.text();
  check(
    "employee swap page shows completed swaps and open offers",
    employeeSwapPage.status === 200 &&
      employeeSwapHtml.includes("Shift Swaps") &&
      employeeSwapHtml.includes("Completed, rejected and cancelled"),
  );

  const swapForeignOrg = await prisma.organization.create({ data: { name: "Swap Other Tenant", timezone: "UTC" } });
  const swapForeignUser = await prisma.user.create({
    data: {
      organizationId: swapForeignOrg.id,
      email: `swap-foreign-${Date.now()}@example.test`,
      passwordHash: "not-a-real-hash",
      name: "Foreign Swapper",
      role: "EMPLOYEE",
    },
  });
  const swapForeignEmployee = await prisma.employee.create({
    data: {
      organizationId: swapForeignOrg.id,
      userId: swapForeignUser.id,
      employeeCode: "SWAP-OTHER-1",
      firstName: "Foreign",
      lastName: "Swapper",
    },
  });
  const swapForeignLocation = await prisma.location.create({
    data: { organizationId: swapForeignOrg.id, name: "Foreign Site", timezone: "UTC" },
  });
  const swapForeignSchedule = await prisma.schedule.create({
    data: {
      organizationId: swapForeignOrg.id,
      locationId: swapForeignLocation.id,
      weekStart: new Date(),
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
  });
  const swapForeignShift = await prisma.shift.create({
    data: {
      organizationId: swapForeignOrg.id,
      scheduleId: swapForeignSchedule.id,
      employeeId: swapForeignEmployee.id,
      locationId: swapForeignLocation.id,
      businessDate: "2030-01-01",
      timezone: "UTC",
      startAt: new Date("2030-01-01T09:00:00.000Z"),
      endAt: new Date("2030-01-01T17:00:00.000Z"),
      status: "SCHEDULED",
      publishedAt: new Date(),
    },
  });
  const swapForeignRequest = await prisma.shiftSwapRequest.create({
    data: {
      organizationId: swapForeignOrg.id,
      requestType: "GIVE_AWAY",
      requesterEmployeeId: swapForeignEmployee.id,
      shiftId: swapForeignShift.id,
      status: "PENDING",
    },
  });
  const crossTenantSwap = await api(alexSwap.cookie, `/api/manage/swaps/${swapForeignRequest.id}`, { method: "GET" });
  check("manager cannot read another organization's swap", crossTenantSwap.status === 404, `status ${crossTenantSwap.status}`);
  const crossTenantReview = await api(alexSwap.cookie, `/api/manage/swaps/${swapForeignRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "reject" }),
  });
  check("manager cannot review another organization's swap", crossTenantReview.status === 404, `status ${crossTenantReview.status}`);

  await prisma.shiftSwapEvent.deleteMany({ where: { request: { organizationId: swapForeignOrg.id } } });
  await prisma.shiftAssignmentHistory.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.shiftSwapRequest.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.shift.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.schedule.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.location.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.employee.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.user.deleteMany({ where: { organizationId: swapForeignOrg.id } });
  await prisma.organization.delete({ where: { id: swapForeignOrg.id } });
  check("swap cross-tenant fixture cleaned up", (await prisma.organization.findUnique({ where: { id: swapForeignOrg.id } })) === null);

  console.log("\nRestricted fields");
  const restricted = await api(maya.cookie, "/api/profile", {
    method: "PATCH",
    body: JSON.stringify({ positionId: "hacked", status: "TERMINATED", role: "ADMIN" }),
  });
  check("restricted employment fields cannot be changed", restricted.status === 400, `status ${restricted.status}`);

  const after = await prisma.employee.findUnique({ where: { id: mayaEmployee.id } });
  check("employee record is unchanged after the attempt", after.status === "ACTIVE" && after.positionId === mayaEmployee.positionId);

  const phone = await api(maya.cookie, "/api/profile", {
    method: "PATCH",
    body: JSON.stringify({ phone: "+1 (718) 555-0143" }),
  });
  check("permitted contact field can be updated", phone.status === 200 && phone.body?.data?.phone?.includes("0143"));

  const badAvailability = await api(maya.cookie, "/api/availability", {
    method: "PUT",
    body: JSON.stringify({ days: [{ dayOfWeek: 0, isAvailable: true, startMinute: 600, endMinute: 500 }] }),
  });
  check("invalid availability payload is rejected", badAvailability.status === 400, `status ${badAvailability.status}`);

  console.log("\nManager access control");
  const alex = await login("alex.rivera@rea-demo.test");
  check("manager can sign in", Boolean(alexSwap.cookie) && alex.response.status === 200);

  const managerHome = await fetch(`${BASE}/app/manage`, {
    headers: { cookie: alexSwap.cookie },
    redirect: "manual",
  });
  const managerHomeHtml = await managerHome.text();
  check("manager overview renders", managerHome.status === 200);
  check("manager page shows approvals and staffing", managerHomeHtml.includes("Team &amp; approvals"));

  const employeeOnManager = await fetch(`${BASE}/app/manage`, {
    headers: { cookie: maya.cookie },
    redirect: "manual",
  });
  check(
    "employee is redirected away from manager pages",
    employeeOnManager.status >= 300 &&
      employeeOnManager.status < 400 &&
      (employeeOnManager.headers.get("location") ?? "").endsWith("/app"),
    `status ${employeeOnManager.status}`,
  );

  const employeeSettings = await api(maya.cookie, "/api/manage/settings", {
    method: "PATCH",
    body: JSON.stringify({ availabilityEnforcement: "OFF" }),
  });
  check("employee cannot change manager settings", employeeSettings.status === 403, `status ${employeeSettings.status}`);

  const employeeCheck = await api(maya.cookie, "/api/manage/shifts/any/availability-check", {
    method: "POST",
    body: "{}",
  });
  check("employee cannot run manager shift checks", employeeCheck.status === 403, `status ${employeeCheck.status}`);

  console.log("\nManager time-off approval");
  const pendingMaya = await prisma.timeOffRequest.findFirst({
    where: { employeeId: mayaEmployee.id, status: "PENDING" },
    orderBy: { createdAt: "desc" },
  });
  const badAction = await api(alexSwap.cookie, `/api/manage/time-off/${pendingMaya.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "maybe" }),
  });
  check("invalid review action is rejected", badAction.status === 400, `status ${badAction.status}`);

  const approve = await api(alexSwap.cookie, `/api/manage/time-off/${pendingMaya.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve", note: "Approved for the smoke test." }),
  });
  check(
    "manager can approve a pending request with a note",
    approve.status === 200 &&
      approve.body?.data?.status === "APPROVED" &&
      approve.body?.data?.reviewNote === "Approved for the smoke test.",
    `status ${approve.status}`,
  );

  const reviewedRow = await prisma.timeOffRequest.findUnique({
    where: { id: pendingMaya.id },
    include: { events: true },
  });
  check(
    "approval is persisted with reviewer identity and an audit event",
    reviewedRow.reviewerName === "Alex Rivera" &&
      reviewedRow.reviewerId !== null &&
      reviewedRow.events.some((event) => event.action === "APPROVED" && event.note === "Approved for the smoke test."),
  );
  const decisionNotice = await prisma.notification.findFirst({
    where: { employeeId: mayaEmployee.id, type: "TIME_OFF_APPROVED" },
    orderBy: { createdAt: "desc" },
  });
  check("employee is notified of the decision", Boolean(decisionNotice));

  const reviewAgain = await api(alexSwap.cookie, `/api/manage/time-off/${pendingMaya.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "reject" }),
  });
  check("already reviewed request cannot be reviewed twice", reviewAgain.status === 409, `status ${reviewAgain.status}`);

  const foreignOrg = await prisma.organization.create({ data: { name: "Other Tenant", timezone: "UTC" } });
  const foreignUser = await prisma.user.create({
    data: {
      organizationId: foreignOrg.id,
      email: `foreign-${Date.now()}@example.test`,
      passwordHash: "not-a-real-hash",
      name: "Foreign Employee",
      role: "EMPLOYEE",
    },
  });
  const foreignEmployee = await prisma.employee.create({
    data: {
      organizationId: foreignOrg.id,
      userId: foreignUser.id,
      employeeCode: "OTHER-1",
      firstName: "Foreign",
      lastName: "Employee",
    },
  });
  const foreignType = await prisma.timeOffType.create({
    data: { organizationId: foreignOrg.id, name: "Vacation" },
  });
  const foreignRequest = await prisma.timeOffRequest.create({
    data: {
      organizationId: foreignOrg.id,
      employeeId: foreignEmployee.id,
      typeId: foreignType.id,
      startDate: futureStart,
      endDate: futureStart,
      status: "PENDING",
    },
  });

  const crossTenant = await api(alexSwap.cookie, `/api/manage/time-off/${foreignRequest.id}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check("manager cannot review another organization's request", crossTenant.status === 404, `status ${crossTenant.status}`);

  const boardHtml = await (await fetch(`${BASE}/app/manage/availability`, { headers: { cookie: alexSwap.cookie } })).text();
  check("manager availability board renders", boardHtml.includes("Employee availability"));
  check("manager board does not leak another tenant's employees", !boardHtml.includes("Foreign Employee"));

  await prisma.timeOffRequest.deleteMany({ where: { organizationId: foreignOrg.id } });
  await prisma.timeOffType.deleteMany({ where: { organizationId: foreignOrg.id } });
  await prisma.employee.deleteMany({ where: { organizationId: foreignOrg.id } });
  await prisma.user.deleteMany({ where: { organizationId: foreignOrg.id } });
  await prisma.organization.delete({ where: { id: foreignOrg.id } });
  check("cross-tenant fixture cleaned up", (await prisma.organization.findUnique({ where: { id: foreignOrg.id } })) === null);

  console.log("\nScheduling integration");
  const conflictShift = await prisma.shift.findFirst({
    where: { employeeId: mayaEmployee.id, status: "SCHEDULED", availabilityStatus: "CONFLICT" },
    orderBy: { startAt: "asc" },
  });
  check("seed contains an availability conflict to review", Boolean(conflictShift));

  const blocked = await api(alexSwap.cookie, `/api/manage/shifts/${conflictShift.id}/availability-check`, {
    method: "POST",
    body: "{}",
  });
  check(
    "strict policy blocks a conflicting assignment",
    blocked.status === 409 && blocked.body?.error?.code === "availability_conflict",
    `status ${blocked.status}`,
  );
  check(
    "blocked check reports the conflicting dates",
    Array.isArray(blocked.body?.error?.details?.conflicts) && blocked.body.error.details.conflicts.length > 0,
  );

  const blankOverride = await api(alexSwap.cookie, `/api/manage/shifts/${conflictShift.id}/availability-check`, {
    method: "POST",
    body: JSON.stringify({ override: true, note: "   " }),
  });
  check(
    "blank override note is rejected when required",
    blankOverride.status === 400 && blankOverride.body?.error?.code === "validation_failed",
    `status ${blankOverride.status}`,
  );

  const override = await api(alexSwap.cookie, `/api/manage/shifts/${conflictShift.id}/availability-check`, {
    method: "POST",
    body: JSON.stringify({ override: true, note: "Employee agreed to stay late." }),
  });
  check(
    "manager override with a note is accepted",
    override.status === 200 &&
      override.body?.data?.status === "OVERRIDDEN" &&
      override.body?.data?.overrideApplied === true,
    `status ${override.status}`,
  );
  const overriddenRow = await prisma.shift.findUnique({ where: { id: conflictShift.id } });
  check(
    "override result and reason are persisted on the shift",
    overriddenRow.availabilityStatus === "OVERRIDDEN" &&
      overriddenRow.availabilityNote === "Employee agreed to stay late.",
  );

  const warnPolicy = await api(alexSwap.cookie, "/api/manage/settings", {
    method: "PATCH",
    body: JSON.stringify({ availabilityEnforcement: "WARN", minimumStaffPerDay: 3 }),
  });
  check(
    "manager can update the scheduling rules",
    warnPolicy.status === 200 &&
      warnPolicy.body?.data?.policy?.availabilityEnforcement === "WARN" &&
      warnPolicy.body?.data?.policy?.minimumStaffPerDay === 3,
    `status ${warnPolicy.status}`,
  );

  const warned = await api(alexSwap.cookie, `/api/manage/shifts/${conflictShift.id}/availability-check`, {
    method: "POST",
    body: "{}",
  });
  check(
    "warn mode allows the assignment but keeps the conflict visible",
    warned.status === 200 && warned.body?.data?.status === "CONFLICT",
    `status ${warned.status}`,
  );

  const restrictPolicy = await api(alexSwap.cookie, "/api/manage/settings", {
    method: "PATCH",
    body: JSON.stringify({ availabilityEnforcement: "STRICT", minimumStaffPerDay: 2 }),
  });
  check("rules can be restored", restrictPolicy.status === 200);

  console.log("\nAttendance — clock in, breaks and clock out");
  const mayaEmployeeRow = await prisma.employee.findFirst({ where: { employeeCode: "NW-1001" } });
  const luisEmployeeRow = await prisma.employee.findFirst({ where: { employeeCode: "NW-1002" } });
  const devonEmployeeRow = await prisma.employee.findFirst({ where: { employeeCode: "NW-1004" } });
  const ninaEmployeeRow = await prisma.employee.findFirst({ where: { employeeCode: "NW-1005" } });
  const alexEmployeeRow = await prisma.employee.findFirst({ where: { employeeCode: "NW-1000" } });

  const orgNow = new Date();
  const orgDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(orgNow);

  async function scheduleFor(employeeId) {
    const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
    return prisma.schedule.findFirst({
      where: { locationId: employee.primaryLocationId, status: "PUBLISHED" },
      orderBy: { weekStart: "asc" },
    });
  }

  async function makeShift(employeeId, { startOffsetMinutes, durationMinutes, businessDateValue = orgDate }) {
    const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
    const schedule = await scheduleFor(employeeId);
    const startAt = new Date(Date.now() + startOffsetMinutes * 60_000);
    const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
    // The seed can place an overnight shift around the current hour. The
    // database forbids overlapping scheduled shifts, so close any seeded
    // shift in this window before adding the fixture (no assertion depends on
    // it staying scheduled).
    await prisma.shift.updateMany({
      where: {
        employeeId,
        status: "SCHEDULED",
        startAt: { lt: endAt },
        endAt: { gt: startAt },
      },
      data: { status: "CANCELLED", revision: { increment: 1 } },
    });
    return prisma.shift.create({
      data: {
        organizationId: employee.organizationId,
        scheduleId: schedule.id,
        employeeId,
        locationId: employee.primaryLocationId,
        departmentId: employee.departmentId,
        positionId: employee.positionId,
        businessDate: businessDateValue,
        timezone: schedule ? "America/New_York" : "America/New_York",
        startAt,
        endAt,
        status: "SCHEDULED",
        publishedAt: new Date(),
        revision: 1,
      },
    });
  }

  // The seed opens a live session (with a break) for whoever is on shift when
  // it runs. Close it so this fixture owns Maya's attendance state.
  const openSessions = await prisma.attendanceRecord.findMany({
    where: { employeeId: mayaEmployeeRow.id, clockOutAt: null },
    select: { id: true },
  });
  for (const session of openSessions) {
    await prisma.attendanceBreak.updateMany({
      where: { attendanceId: session.id, endedAt: null },
      data: { endedAt: new Date() },
    });
    await prisma.attendanceRecord.update({
      where: { id: session.id },
      data: { clockOutAt: new Date() },
    });
  }

  const clockShift = await makeShift(mayaEmployeeRow.id, { startOffsetMinutes: -5, durationMinutes: 240 });
  const clockIn = await api(maya.cookie, "/api/attendance/clock-in", {
    method: "POST",
    body: JSON.stringify({ shiftId: clockShift.id, note: "Smoke clock-in" }),
  });
  check("employee clocks in for an eligible shift", clockIn.status === 201, `status ${clockIn.status}`);

  const duplicateClockIn = await api(maya.cookie, "/api/attendance/clock-in", {
    method: "POST",
    body: JSON.stringify({ shiftId: clockShift.id }),
  });
  check(
    "duplicate clock-in is rejected",
    duplicateClockIn.status === 409 && duplicateClockIn.body?.error?.code === "already_clocked_in",
    `status ${duplicateClockIn.status}`,
  );

  const foreignClockShift = await makeShift(luisEmployeeRow.id, { startOffsetMinutes: -5, durationMinutes: 240 });
  const foreignClockIn = await api(maya.cookie, "/api/attendance/clock-in", {
    method: "POST",
    body: JSON.stringify({ shiftId: foreignClockShift.id }),
  });
  check(
    "employee cannot clock in for another employee's shift",
    foreignClockIn.status === 404,
    `status ${foreignClockIn.status}`,
  );

  const unpaidBreakType = await prisma.breakType.findFirst({
    where: { organizationId: mayaEmployeeRow.organizationId, paid: false },
  });
  const breakStart = await api(maya.cookie, "/api/attendance/breaks/start", {
    method: "POST",
    body: JSON.stringify({ breakTypeId: unpaidBreakType.id }),
  });
  check("employee starts a break", breakStart.status === 201, `status ${breakStart.status}`);

  const secondBreak = await api(maya.cookie, "/api/attendance/breaks/start", {
    method: "POST",
    body: JSON.stringify({ breakTypeId: unpaidBreakType.id }),
  });
  check(
    "a second simultaneous break is rejected",
    secondBreak.status === 409 && secondBreak.body?.error?.code === "break_active",
    `status ${secondBreak.status}`,
  );

  const breakEnd = await api(maya.cookie, "/api/attendance/breaks/end", { method: "POST", body: "{}" });
  check("employee ends the break", breakEnd.status === 200, `status ${breakEnd.status}`);

  const breakEndAgain = await api(maya.cookie, "/api/attendance/breaks/end", { method: "POST", body: "{}" });
  check(
    "ending a break twice is rejected",
    breakEndAgain.status === 409 && breakEndAgain.body?.error?.code === "no_active_break",
    `status ${breakEndAgain.status}`,
  );

  const clockOut = await api(maya.cookie, "/api/attendance/clock-out", {
    method: "POST",
    body: JSON.stringify({ note: "Smoke clock-out" }),
  });
  check(
    "employee clocks out and the server calculates working time",
    clockOut.status === 200 && typeof clockOut.body?.data?.workedMinutes === "number",
    `status ${clockOut.status}`,
  );

  const clockOutAgain = await api(maya.cookie, "/api/attendance/clock-out", { method: "POST", body: "{}" });
  check("duplicate clock-out is rejected", clockOutAgain.status === 409, `status ${clockOutAgain.status}`);

  const storedRecord = await prisma.attendanceRecord.findFirst({ where: { shiftId: clockShift.id } });
  check(
    "clock times and breaks are persisted on the record",
    storedRecord.clockInAt instanceof Date && storedRecord.clockOutAt instanceof Date,
  );
  const storedBreak = await prisma.attendanceBreak.findFirst({ where: { attendanceId: storedRecord.id } });
  check("break history is retained after clock-out", storedBreak?.endedAt instanceof Date);

  // The database now forbids overlapping scheduled shifts for one employee.
  // This fixture's shift is finished, so cancel it before the next fixture
  // creates a shift at an overlapping time for the same employee.
  await prisma.shift.update({ where: { id: clockShift.id }, data: { status: "CANCELLED" } });

  console.log("\nAttendance — late arrival, duplicates and policy");
  const lateShift = await makeShift(mayaEmployeeRow.id, { startOffsetMinutes: -25, durationMinutes: 180 });
  const lateIn = await api(maya.cookie, "/api/attendance/clock-in", {
    method: "POST",
    body: JSON.stringify({ shiftId: lateShift.id }),
  });
  const lateHistory = await api(maya.cookie, "/api/attendance/corrections", { method: "GET" });
  const lateRow = lateHistory.body?.data?.history?.find((row) => row.attendanceId !== storedRecord.id && row.clockOutAt == null);
  check("a clock-in after the grace period is reported as late", lateIn.status === 201 && lateRow?.status === "LATE", `status ${lateRow?.status}`);
  const lateOut = await api(maya.cookie, "/api/attendance/clock-out", { method: "POST", body: "{}" });
  check("late session can be clocked out", lateOut.status === 200, `status ${lateOut.status}`);

  const raceShift = await makeShift(devonEmployeeRow.id, { startOffsetMinutes: -2, durationMinutes: 120 });
  const devon = await login("devon.brooks@rea-demo.test");
  const [raceA, raceB] = await Promise.all([
    api(devon.cookie, "/api/attendance/clock-in", { method: "POST", body: JSON.stringify({ shiftId: raceShift.id }) }),
    api(devon.cookie, "/api/attendance/clock-in", { method: "POST", body: JSON.stringify({ shiftId: raceShift.id }) }),
  ]);
  const raceStatuses = [raceA.status, raceB.status].sort();
  check(
    "two simultaneous clock-ins create exactly one session",
    raceStatuses[0] === 201 && raceStatuses[1] === 409,
    `statuses ${raceStatuses.join(",")}`,
  );

  const policyUpdate = await api(alexSwap.cookie, "/api/manage/attendance/policy", {
    method: "PATCH",
    body: JSON.stringify({ earlyClockInMinutes: 5, graceMinutes: 3 }),
  });
  check(
    "manager can change the attendance rules",
    policyUpdate.status === 200 && policyUpdate.body?.data?.policy?.earlyClockInMinutes === 5,
    `status ${policyUpdate.status}`,
  );

  // The seeded evening shift for this employee runs 22:00-03:00 UTC, so put
  // the early-window probe after it. The rule is one scheduled shift at a time.
  const earlyShift = await makeShift(devonEmployeeRow.id, { startOffsetMinutes: 8 * 60, durationMinutes: 120 });
  const earlyAttempt = await api(devon.cookie, "/api/attendance/clock-in", {
    method: "POST",
    body: JSON.stringify({ shiftId: earlyShift.id }),
  });
  check(
    "clock-in outside the configured early window is rejected",
    earlyAttempt.status === 409 && earlyAttempt.body?.error?.code === "too_early",
    `status ${earlyAttempt.status}`,
  );
  await api(alexSwap.cookie, "/api/manage/attendance/policy", {
    method: "PATCH",
    body: JSON.stringify({ earlyClockInMinutes: 15, graceMinutes: 5 }),
  });

  console.log("\nAttendance — correction workflow");
  const historyAfter = await api(maya.cookie, "/api/attendance/corrections", { method: "GET" });
  const completedRow = historyAfter.body?.data?.history?.find(
    (row) =>
      row.clockOutAt &&
      new Date(row.clockOutAt).getTime() - new Date(row.clockInAt).getTime() > 60 * 60_000,
  );
  const correctionSubmit = await api(maya.cookie, "/api/attendance/corrections", {
    method: "POST",
    body: JSON.stringify({
      attendanceId: completedRow.attendanceId,
      field: "CLOCK_OUT",
      proposedValue: new Date(new Date(completedRow.clockOutAt).getTime() - 5 * 60_000).toISOString(),
      reason: "WRONG_TIME",
      explanation: "Smoke correction.",
    }),
  });
  check(
    "employee submits a correction request",
    correctionSubmit.status === 201,
    `status ${correctionSubmit.status} ${JSON.stringify(correctionSubmit.body?.error ?? {})}`,
  );

  const duplicateCorrection = await api(maya.cookie, "/api/attendance/corrections", {
    method: "POST",
    body: JSON.stringify({
      attendanceId: completedRow.attendanceId,
      field: "CLOCK_OUT",
      proposedValue: new Date(new Date(completedRow.clockOutAt).getTime() - 3 * 60_000).toISOString(),
      reason: "WRONG_TIME",
    }),
  });
  check(
    "a second pending correction for the same record is rejected",
    duplicateCorrection.status === 409 && duplicateCorrection.body?.error?.code === "correction_pending",
    `status ${duplicateCorrection.status}`,
  );

  const employeeQueue = await api(maya.cookie, "/api/manage/attendance/corrections", { method: "GET" });
  check("employee cannot read the manager correction queue", employeeQueue.status === 403, `status ${employeeQueue.status}`);

  const selfReview = await api(maya.cookie, `/api/manage/attendance/corrections/${correctionSubmit.body?.data?.correctionId}/review`, {
    method: "POST",
    body: JSON.stringify({ action: "approve" }),
  });
  check("employee cannot approve attendance corrections", selfReview.status === 403, `status ${selfReview.status}`);

  const queue = await api(alexSwap.cookie, "/api/manage/attendance/corrections?status=PENDING", { method: "GET" });
  check(
    "manager sees the pending correction",
    queue.status === 200 && queue.body?.data?.rows?.some((row) => row.id === correctionSubmit.body?.data?.correctionId),
    `status ${queue.status}`,
  );

  const correctionBefore = await prisma.attendanceCorrection.findUnique({
    where: { id: correctionSubmit.body?.data?.correctionId },
  });
  const approveCorrection = await api(
    alexSwap.cookie,
    `/api/manage/attendance/corrections/${correctionSubmit.body?.data?.correctionId}/review`,
    { method: "POST", body: JSON.stringify({ action: "approve", note: "Approved in the smoke test." }) },
  );
  const recordAfterCorrection = await prisma.attendanceRecord.findUnique({
    where: { id: completedRow.attendanceId },
    include: { corrections: true },
  });
  check(
    "manager approves a correction and the record changes",
    approveCorrection.status === 200 &&
      approveCorrection.body?.data?.applied === true &&
      recordAfterCorrection.clockOutAt.getTime() === correctionBefore.proposedValue.getTime(),
    `status ${approveCorrection.status}`,
  );
  const approvedCorrection = recordAfterCorrection.corrections.find(
    (row) => row.id === correctionSubmit.body?.data?.correctionId,
  );
  check(
    "the original value and reviewer stay in the audit history",
    approvedCorrection.originalValue.getTime() === correctionBefore.originalValue.getTime() &&
      approvedCorrection.reviewerName === "Alex Rivera",
  );
  const correctionEvents = await prisma.attendanceCorrectionEvent.findMany({
    where: { correctionId: correctionSubmit.body?.data?.correctionId },
  });
  check(
    "correction audit records submission and approval",
    correctionEvents.some((row) => row.action === "SUBMITTED") &&
      correctionEvents.some((row) => row.action === "APPROVED"),
  );
  const correctionNotice = await prisma.notification.findFirst({
    where: { employeeId: mayaEmployeeRow.id, type: "ATTENDANCE_CORRECTION" },
    orderBy: { createdAt: "desc" },
  });
  check("employee is notified of the correction decision", Boolean(correctionNotice));

  const approveCorrectionAgain = await api(
    alexSwap.cookie,
    `/api/manage/attendance/corrections/${correctionSubmit.body?.data?.correctionId}/review`,
    { method: "POST", body: JSON.stringify({ action: "approve" }) },
  );
  check("a reviewed correction cannot be reviewed twice", approveCorrectionAgain.status === 409, `status ${approveCorrectionAgain.status}`);

  const luisPending = await prisma.attendanceCorrection.findFirst({
    where: { employeeId: luisEmployeeRow.id, status: "PENDING" },
  });
  const rejectCorrection = await api(
    alexSwap.cookie,
    `/api/manage/attendance/corrections/${luisPending.id}/review`,
    { method: "POST", body: JSON.stringify({ action: "reject", note: "Times do not match the terminal log." }) },
  );
  const rejectedRow = await prisma.attendanceCorrection.findUnique({ where: { id: luisPending.id } });
  const luisRecord = await prisma.attendanceRecord.findUnique({ where: { id: luisPending.attendanceId } });
  check(
    "manager rejects a correction without changing the record",
    rejectCorrection.status === 200 &&
      rejectedRow.status === "REJECTED" &&
      luisRecord.clockOutAt.getTime() === luisPending.originalValue.getTime(),
    `status ${rejectCorrection.status}`,
  );

  console.log("\nAttendance — manager board, absences and reports");
  const absentShift = await makeShift(devonEmployeeRow.id, {
    startOffsetMinutes: -60 * 8,
    durationMinutes: 180,
    businessDateValue: orgDate,
  });
  const board = await api(alexSwap.cookie, `/api/manage/attendance?date=${orgDate}`, { method: "GET" });
  check("manager live attendance board renders data", board.status === 200 && Array.isArray(board.body?.data?.rows), `status ${board.status}`);
  const absentRow = board.body?.data?.rows?.find((row) => row.shift?.id === absentShift.id);
  check(
    "a shift with no punch becomes absent only after the absence window",
    absentRow?.status === "ABSENT",
    `status ${absentRow?.status}`,
  );

  const boardWithException =
    board.body?.data?.rows?.filter((row) => (row.exceptions ?? []).length > 0) ?? [];
  check("the board lists attendance exceptions", boardWithException.length > 0);

  // Deterministic missing-clock-out fixture: a shift that ended four hours ago
  // with an open session. Unpaid break time stays zero.
  const missingFixtureShift = await makeShift(luisEmployeeRow.id, {
    startOffsetMinutes: -7 * 60,
    durationMinutes: 180,
    businessDateValue: orgDate,
  });
  // One open session per employee is a database invariant (partial unique
  // index). Close any earlier open fixture so this one can be created.
  await prisma.attendanceRecord.updateMany({
    where: { employeeId: luisEmployeeRow.id, clockOutAt: null },
    data: { clockOutAt: new Date(missingFixtureShift.startAt.getTime() - 60_000) },
  });
  const missingFixtureRecord = await prisma.attendanceRecord.create({
    data: {
      organizationId: luisEmployeeRow.organizationId,
      employeeId: luisEmployeeRow.id,
      shiftId: missingFixtureShift.id,
      locationId: missingFixtureShift.locationId,
      businessDate: missingFixtureShift.businessDate,
      timezone: missingFixtureShift.timezone,
      scheduledStartAt: missingFixtureShift.startAt,
      scheduledEndAt: missingFixtureShift.endAt,
      clockInAt: new Date(missingFixtureShift.startAt.getTime() - 2 * 60_000),
      clockOutAt: null,
      source: "IMPORT",
    },
  });
  const openRecordBoard = await api(
    alexSwap.cookie,
    `/api/manage/attendance?date=${missingFixtureRecord.businessDate}`,
    { method: "GET" },
  );
  const missingOutRow = openRecordBoard.body?.data?.rows?.find(
    (row) => row.shift?.id === missingFixtureShift.id && row.status === "MISSING_CLOCK_OUT",
  );
  check("a session without a clock-out is flagged", Boolean(missingOutRow));

  const alertsFirst = await api(alexSwap.cookie, "/api/manage/attendance/alerts", {
    method: "POST",
    body: "{}",
  });
  check(
    "manager can send attendance exception alerts",
    alertsFirst.status === 200 && alertsFirst.body?.data?.notified >= 1,
    `status ${alertsFirst.status} notified ${alertsFirst.body?.data?.notified}`,
  );
  const alertsSecond = await api(alexSwap.cookie, "/api/manage/attendance/alerts", {
    method: "POST",
    body: "{}",
  });
  check(
    "repeated exception alerts are suppressed",
    alertsSecond.status === 200 && alertsSecond.body?.data?.notified === 0,
    `notified ${alertsSecond.body?.data?.notified}`,
  );
  const missingAlert = await prisma.notification.findFirst({
    where: { employeeId: luisEmployeeRow.id, type: "ATTENDANCE_EXCEPTION", title: "Missing clock-out" },
  });
  check("the employee receives the missing clock-out alert", Boolean(missingAlert));

  const recordDetail = await api(alexSwap.cookie, `/api/manage/attendance/${completedRow.attendanceId}`, { method: "GET" });
  check(
    "manager opens an individual attendance record with metrics and breaks",
    recordDetail.status === 200 &&
      typeof recordDetail.body?.data?.metrics?.workedMinutes === "number" &&
      recordDetail.body?.data?.corrections?.length >= 1,
    `status ${recordDetail.status}`,
  );

  const foreignRecord = await api(alexSwap.cookie, "/api/manage/attendance/does-not-exist", { method: "GET" });
  check("an unknown attendance record is a 404", foreignRecord.status === 404, `status ${foreignRecord.status}`);

  const csvResponse = await fetch(`${BASE}/api/manage/attendance/report?from=${orgDate}&to=${orgDate}&format=csv`, {
    headers: { cookie: alexSwap.cookie },
  });
  const csvText = await csvResponse.text();
  check(
    "attendance CSV report is generated from stored records",
    csvResponse.status === 200 &&
      (csvResponse.headers.get("content-type") ?? "").includes("text/csv") &&
      csvText.includes("Worked minutes"),
    `status ${csvResponse.status}`,
  );

  const reportJson = await api(alexSwap.cookie, `/api/manage/attendance/report?from=${orgDate}&to=${orgDate}`, { method: "GET" });
  check(
    "attendance report totals come from real sessions",
    reportJson.status === 200 && reportJson.body?.data?.totals?.sessions >= 1,
    `status ${reportJson.status}`,
  );

  const approvedLeaveType = await prisma.timeOffType.findFirst({ where: { organizationId: mayaEmployeeRow.organizationId } });
  const leaveDate = orgDate;
  const leaveRequest = await prisma.timeOffRequest.create({
    data: {
      organizationId: mayaEmployeeRow.organizationId,
      employeeId: ninaEmployeeRow.id,
      typeId: approvedLeaveType.id,
      startDate: leaveDate,
      endDate: leaveDate,
      status: "APPROVED",
      reviewerName: "Alex Rivera",
      reviewedAt: new Date(),
    },
  });
  const leaveShift = await makeShift(ninaEmployeeRow.id, { startOffsetMinutes: -5, durationMinutes: 120 });
  const ninaLogin = await login("nina.patel@rea-demo.test");
  const leaveClockIn = await api(ninaLogin.cookie, "/api/attendance/clock-in", {
    method: "POST",
    body: JSON.stringify({ shiftId: leaveShift.id }),
  });
  check(
    "an approved time-off day blocks clock-in",
    leaveClockIn.status === 409 && leaveClockIn.body?.error?.code === "approved_time_off",
    `status ${leaveClockIn.status}`,
  );
  const leaveBoard = await api(alexSwap.cookie, `/api/manage/attendance?date=${leaveDate}`, { method: "GET" });
  const leaveRow = leaveBoard.body?.data?.rows?.find((row) => row.shift?.id === leaveShift.id);
  check("approved time off is shown instead of absence", leaveRow?.status === "TIME_OFF", `status ${leaveRow?.status}`);
  await prisma.timeOffRequest.delete({ where: { id: leaveRequest.id } });

  const managerAttendancePage = await (await fetch(`${BASE}/app/manage/attendance`, { headers: { cookie: alexSwap.cookie } })).text();
  check(
    "manager attendance page renders the live board and correction queue",
    managerAttendancePage.includes("Live attendance") && managerAttendancePage.includes("Correction requests"),
  );
  const employeeAttendancePage = await (await fetch(`${BASE}/app/attendance`, { headers: { cookie: maya.cookie } })).text();
  check(
    "employee attendance page renders clock actions and history",
    employeeAttendancePage.includes("My attendance history") && employeeAttendancePage.includes("Report a missing or wrong punch"),
  );

  const employeeOnManagerAttendance = await fetch(`${BASE}/app/manage/attendance`, {
    headers: { cookie: maya.cookie },
    redirect: "manual",
  });
  check(
    "employee is redirected away from the manager attendance page",
    employeeOnManagerAttendance.status >= 300 &&
      employeeOnManagerAttendance.status < 400 &&
      (employeeOnManagerAttendance.headers.get("location") ?? "").endsWith("/app"),
    `status ${employeeOnManagerAttendance.status}`,
  );

  console.log("\nTimesheets — calculation, locking and export");
  const alexTs = await login("alex.rivera@rea-demo.test");
  const timesheetPeriod = await prisma.payPeriod.findFirst({
    where: { organizationId: mayaEmployee.organizationId },
    orderBy: { startDate: "asc" },
  });

  const employeeTimesheets = await api(maya.cookie, "/api/timesheets");
  check(
    "employee sees own timesheets by pay period",
    employeeTimesheets.status === 200 &&
      Array.isArray(employeeTimesheets.body?.data?.periods) &&
      employeeTimesheets.body.data.periods.length > 0,
    `status ${employeeTimesheets.status}`,
  );

  const employeeOnManagerTimesheets = await api(maya.cookie, "/api/manage/timesheets");
  check(
    "employee cannot read the manager timesheet queue",
    employeeOnManagerTimesheets.status === 403,
    `status ${employeeOnManagerTimesheets.status}`,
  );

  const employeeRecalculate = await api(maya.cookie, "/api/manage/timesheets/recalculate", {
    method: "POST",
    body: JSON.stringify({ payPeriodId: timesheetPeriod.id }),
  });
  check(
    "employee cannot recalculate timesheets",
    employeeRecalculate.status === 403,
    `status ${employeeRecalculate.status}`,
  );

  const priyaEntry = await prisma.timesheetEntry.findFirst({
    where: { employeeId: priyaEmployee.id, payPeriodId: timesheetPeriod.id },
  });
  const foreignFlag = await api(maya.cookie, `/api/timesheets/${priyaEntry.id}/flag`, {
    method: "POST",
    body: JSON.stringify({ note: "Trying to change another employee's hours." }),
  });
  check(
    "employee cannot flag another employee's timesheet",
    foreignFlag.status === 404,
    `status ${foreignFlag.status}`,
  );

  const ownEntry = await prisma.timesheetEntry.findFirst({
    where: { employeeId: mayaEmployee.id, payPeriodId: timesheetPeriod.id },
  });
  const shortFlag = await api(maya.cookie, `/api/timesheets/${ownEntry.id}/flag`, {
    method: "POST",
    body: JSON.stringify({ note: "x" }),
  });
  check("a flag needs a real note", shortFlag.status === 400, `status ${shortFlag.status}`);

  const ownFlag = await api(maya.cookie, `/api/timesheets/${ownEntry.id}/flag`, {
    method: "POST",
    body: JSON.stringify({ note: "I started 10 minutes early on this day." }),
  });
  const flaggedRow = await prisma.timesheetEntry.findUnique({ where: { id: ownEntry.id } });
  check(
    "employee flag is stored without changing hours",
    ownFlag.status === 200 &&
      Boolean(flaggedRow.employeeFlagNote) &&
      flaggedRow.regularMinutes === ownEntry.regularMinutes,
    `status ${ownFlag.status}`,
  );

  const timesheetBoard = await api(alexTs.cookie, `/api/manage/timesheets?payPeriodId=${timesheetPeriod.id}`);
  check(
    "manager sees the timesheet queue for a pay period",
    timesheetBoard.status === 200 && timesheetBoard.body?.data?.entries?.length > 0,
    `status ${timesheetBoard.status} rows ${timesheetBoard.body?.data?.entries?.length}`,
  );

  const recalcFirst = await api(alexTs.cookie, "/api/manage/timesheets/recalculate", {
    method: "POST",
    body: JSON.stringify({ payPeriodId: timesheetPeriod.id }),
  });
  const sumBefore = await prisma.timesheetEntry.aggregate({
    where: { payPeriodId: timesheetPeriod.id },
    _sum: { regularMinutes: true, overtimeMinutes: true },
    _count: true,
  });
  const recalcSecond = await api(alexTs.cookie, "/api/manage/timesheets/recalculate", {
    method: "POST",
    body: JSON.stringify({ payPeriodId: timesheetPeriod.id }),
  });
  const sumAfter = await prisma.timesheetEntry.aggregate({
    where: { payPeriodId: timesheetPeriod.id },
    _sum: { regularMinutes: true, overtimeMinutes: true },
    _count: true,
  });
  check(
    "recalculation is idempotent (no duplicated rows or hours)",
    recalcFirst.status === 200 &&
      recalcSecond.status === 200 &&
      recalcSecond.body?.data?.entriesCreated === 0 &&
      sumAfter._count === sumBefore._count &&
      sumAfter._sum.regularMinutes === sumBefore._sum.regularMinutes &&
      sumAfter._sum.overtimeMinutes === sumBefore._sum.overtimeMinutes,
    `created ${recalcSecond.body?.data?.entriesCreated} rows ${sumBefore._count}->${sumAfter._count}`,
  );

  const recalculatedRow = await prisma.timesheetEntry.findFirst({
    where: { employeeId: mayaEmployee.id, payPeriodId: timesheetPeriod.id, status: "APPROVED" },
  });
  const lockedEdit = await api(alexTs.cookie, `/api/manage/timesheets/${recalculatedRow.id}`, {
    method: "PATCH",
    body: JSON.stringify({ regularMinutes: 1, reason: "Testing the lock." }),
  });
  check(
    "approved entries reject edits",
    lockedEdit.status === 409,
    `status ${lockedEdit.status}`,
  );

  const editableRow = await prisma.timesheetEntry.findFirst({
    where: { payPeriodId: timesheetPeriod.id, status: "PENDING_REVIEW" },
  });
  const editNoReason = await api(alexTs.cookie, `/api/manage/timesheets/${editableRow.id}`, {
    method: "PATCH",
    body: JSON.stringify({ regularMinutes: editableRow.regularMinutes + 5 }),
  });
  check("a correction without a reason is rejected", editNoReason.status === 400, `status ${editNoReason.status}`);

  const edited = await api(alexTs.cookie, `/api/manage/timesheets/${editableRow.id}`, {
    method: "PATCH",
    body: JSON.stringify({ regularMinutes: editableRow.regularMinutes + 5, reason: "Punch rounding dispute." }),
  });
  const editAudit = await prisma.timesheetAuditLog.findFirst({
    where: { timesheetEntryId: editableRow.id, action: "CORRECTED", fieldChanged: "regularMinutes" },
  });
  check(
    "a correction writes old value, new value and reason to the audit log",
    edited.status === 200 &&
      editAudit?.oldValue === String(editableRow.regularMinutes) &&
      editAudit?.newValue === String(editableRow.regularMinutes + 5) &&
      editAudit?.reason === "Punch rounding dispute.",
    `status ${edited.status}`,
  );

  const approved = await api(alexTs.cookie, `/api/manage/timesheets/${editableRow.id}/approve`, {
    method: "POST",
    body: "{}",
  });
  check("manager approval locks the entry", approved.status === 200, `status ${approved.status}`);

  const tsApproveAgain = await api(alexTs.cookie, `/api/manage/timesheets/${editableRow.id}/approve`, {
    method: "POST",
    body: "{}",
  });
  check("an approved entry cannot be approved twice", tsApproveAgain.status === 409, `status ${tsApproveAgain.status}`);

  const reopenNoReason = await api(alexTs.cookie, `/api/manage/timesheets/${editableRow.id}/reopen`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  check("reopening needs a reason", reopenNoReason.status === 400, `status ${reopenNoReason.status}`);

  const reopened = await api(alexTs.cookie, `/api/manage/timesheets/${editableRow.id}/reopen`, {
    method: "POST",
    body: JSON.stringify({ reason: "Employee disputed the rounding." }),
  });
  const reopenAudit = await prisma.timesheetAuditLog.findFirst({
    where: { timesheetEntryId: editableRow.id, action: "REOPENED" },
  });
  check(
    "reopening an approved entry is audited",
    reopened.status === 200 && Boolean(reopenAudit),
    `status ${reopened.status}`,
  );

  const rejectTarget = await prisma.timesheetEntry.findFirst({
    where: { payPeriodId: timesheetPeriod.id, status: "DRAFT" },
  });
  const rejectNoReason = await api(alexTs.cookie, `/api/manage/timesheets/${rejectTarget.id}/reject`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  check("rejection needs an explanation", rejectNoReason.status === 400, `status ${rejectNoReason.status}`);

  const rejected = await api(alexTs.cookie, `/api/manage/timesheets/${rejectTarget.id}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason: "Hours do not match the schedule." }),
  });
  const rejectionNotice = await prisma.notification.findFirst({
    where: { employeeId: rejectTarget.employeeId, type: "TIMESHEET_REJECTED" },
  });
  check(
    "rejection records the reason and notifies the employee",
    rejected.status === 200 && Boolean(rejectionNotice),
    `status ${rejected.status}`,
  );

  // One open session per employee is a database invariant. Close any earlier
  // open fixture for this employee before creating the missing-punch case.
  await prisma.attendanceRecord.updateMany({
    where: { employeeId: priyaEmployee.id, clockOutAt: null },
    data: { clockOutAt: new Date(`${timesheetPeriod.endDate}T13:00:00.000Z`) },
  });
  const missingAttendance = await prisma.attendanceRecord.create({
    data: {
      organizationId: mayaEmployee.organizationId,
      employeeId: priyaEmployee.id,
      businessDate: timesheetPeriod.endDate,
      timezone: "America/New_York",
      clockInAt: new Date(`${timesheetPeriod.endDate}T14:00:00.000Z`),
      clockOutAt: null,
      source: "IMPORT",
    },
  });
  await api(alexTs.cookie, "/api/manage/timesheets/recalculate", {
    method: "POST",
    body: JSON.stringify({ payPeriodId: timesheetPeriod.id }),
  });
  const missingEntry = await prisma.timesheetEntry.findFirst({
    where: { employeeId: priyaEmployee.id, payPeriodId: timesheetPeriod.id, missingPunchFlag: true },
  });
  const approveMissing = await api(alexTs.cookie, `/api/manage/timesheets/${missingEntry.id}/approve`, {
    method: "POST",
    body: "{}",
  });
  check(
    "a clock-in with no clock-out is flagged and cannot be approved",
    Boolean(missingEntry) && missingEntry.regularMinutes === 0 && approveMissing.status === 409,
    `status ${approveMissing.status}`,
  );
  await prisma.attendanceRecord.delete({ where: { id: missingAttendance.id } });

  const exported = await api(
    alexTs.cookie,
    `/api/manage/timesheets/export?payPeriodId=${timesheetPeriod.id}&format=json`,
  );
  const csvHeader = exported.body?.data?.csv?.split("\n")[0] ?? "";
  const csvRows = (exported.body?.data?.csv ?? "").trim().split("\n").slice(1);
  const approvedCount = await prisma.timesheetEntry.count({
    where: { payPeriodId: timesheetPeriod.id, status: "APPROVED" },
  });
  check(
    "CSV exports only approved rows with the documented columns",
    exported.status === 200 &&
      csvHeader ===
        "employee_code,employee_name,pay_period_start,pay_period_end,business_date,regular_hours,overtime_hours,break_minutes_deducted,total_hours,status,policy_name,calculation_version,calculated_at,approved_at,approved_by" &&
      csvRows.length === approvedCount &&
      csvRows.every((line) => line.includes(",APPROVED,")),
    `status ${exported.status} rows ${csvRows.length}/${approvedCount}`,
  );

  const employeeTimesheetPage = await (
    await fetch(`${BASE}/app/timesheets`, { headers: { cookie: maya.cookie } })
  ).text();
  check(
    "employee timesheet page renders totals and the flag action",
    employeeTimesheetPage.includes("My timesheets") && employeeTimesheetPage.includes("Flag a discrepancy"),
  );

  const managerTimesheetPage = await (
    await fetch(`${BASE}/app/manage/timesheets?payPeriodId=${timesheetPeriod.id}`, {
      headers: { cookie: alexTs.cookie },
    })
  ).text();
  check(
    "manager timesheet page renders the queue and policy versions",
    managerTimesheetPage.includes("Pay period") && managerTimesheetPage.includes("Overtime policy versions"),
  );

  const employeeOnManagerTimesheetPage = await fetch(`${BASE}/app/manage/timesheets`, {
    headers: { cookie: maya.cookie },
    redirect: "manual",
  });
  check(
    "employee is redirected away from the manager timesheet page",
    employeeOnManagerTimesheetPage.status >= 300 &&
      employeeOnManagerTimesheetPage.status < 400 &&
      (employeeOnManagerTimesheetPage.headers.get("location") ?? "").endsWith("/app"),
    `status ${employeeOnManagerTimesheetPage.status}`,
  );

  console.log("\nNotifications and communication");
  const cnAlexEmployee = await prisma.employee.findFirst({ where: { employeeCode: "NW-1000" } });
  const sofiaEmployeeRow = await prisma.employee.findFirst({ where: { employeeCode: "NW-1007" } });
  const downtownLocation = await prisma.location.findFirst({
    where: { organizationId: mayaEmployee.organizationId, name: "Downtown Bistro" },
  });

  const ownNotifications = await api(maya.cookie, "/api/notifications?filter=all");
  check(
    "employee reads their own notification history",
    ownNotifications.status === 200 && Array.isArray(ownNotifications.body?.data?.rows),
    `status ${ownNotifications.status}`,
  );

  const luisNotification = await prisma.notification.findFirst({
    where: { employeeId: luisEmployeeRow.id },
  });
  const foreignRead = await api(maya.cookie, `/api/notifications/${luisNotification.id}/read`, {
    method: "POST",
    body: "{}",
  });
  check(
    "employee cannot mark another employee's notification read",
    foreignRead.status === 404,
    `status ${foreignRead.status}`,
  );

  const employeeOnHealth = await api(maya.cookie, "/api/manage/notifications");
  const employeeRunJobs = await api(maya.cookie, "/api/manage/notifications/run", {
    method: "POST",
    body: "{}",
  });
  check(
    "employees cannot read notification health or run jobs",
    employeeOnHealth.status === 403 && employeeRunJobs.status === 403,
    `health ${employeeOnHealth.status} run ${employeeRunJobs.status}`,
  );

  const healthBefore = await api(alexTs.cookie, "/api/manage/notifications");
  const seededFailure = healthBefore.body?.data?.failures?.find((row) =>
    row.title.includes("delivery failed"),
  );
  check(
    "failed deliveries are visible to managers",
    healthBefore.status === 200 && Boolean(seededFailure) && seededFailure.attempts >= 5,
    `status ${healthBefore.status}`,
  );

  const retried = await api(alexTs.cookie, `/api/manage/notifications/${seededFailure.id}/retry`, {
    method: "POST",
    body: "{}",
  });
  const retriedRow = await prisma.notification.findUnique({ where: { id: seededFailure.id } });
  check(
    "a failed delivery can be retried and becomes delivered",
    retried.status === 200 && retriedRow.deliveryStatus === "DELIVERED",
    `status ${retried.status} row ${retriedRow.deliveryStatus}`,
  );

  const roleAnnouncement = await api(alexTs.cookie, "/api/manage/announcements", {
    method: "POST",
    body: JSON.stringify({
      title: "Managers only: month-end review",
      body: "Please finish timesheet approvals before Friday.",
      targetType: "ROLE",
      targetValue: "MANAGER",
    }),
  });
  const managerRecipients = await prisma.employee.count({
    where: {
      organizationId: mayaEmployee.organizationId,
      status: { not: "TERMINATED" },
      user: { role: { in: ["MANAGER", "ADMIN"] } },
    },
  });
  const managerAnnouncementNotice = await prisma.notification.findFirst({
    where: {
      type: "ANNOUNCEMENT",
      relatedEntityId: roleAnnouncement.body?.data?.id,
      employeeId: cnAlexEmployee.id,
    },
  });
  const employeeAnnouncementNotice = await prisma.notification.findFirst({
    where: {
      type: "ANNOUNCEMENT",
      relatedEntityId: roleAnnouncement.body?.data?.id,
      employeeId: mayaEmployee.id,
    },
  });
  check(
    "role-targeted announcement reaches only that role",
    roleAnnouncement.status === 201 &&
      roleAnnouncement.body?.data?.recipients === managerRecipients &&
      Boolean(managerAnnouncementNotice) &&
      !employeeAnnouncementNotice,
    `status ${roleAnnouncement.status} recipients ${roleAnnouncement.body?.data?.recipients} expected ${managerRecipients}`,
  );

  const locationAnnouncement = await api(alexTs.cookie, "/api/manage/announcements", {
    method: "POST",
    body: JSON.stringify({
      title: "Downtown team huddle",
      body: "Huddle at 3 PM in the back room.",
      targetType: "LOCATION",
      targetValue: downtownLocation.id,
    }),
  });
  const mayaLocationNotice = await prisma.notification.findFirst({
    where: {
      type: "ANNOUNCEMENT",
      relatedEntityId: locationAnnouncement.body?.data?.id,
      employeeId: mayaEmployee.id,
    },
  });
  const sofiaLocationNotice = await prisma.notification.findFirst({
    where: {
      type: "ANNOUNCEMENT",
      relatedEntityId: locationAnnouncement.body?.data?.id,
      employeeId: sofiaEmployeeRow.id,
    },
  });
  check(
    "location-targeted announcement reaches only that location",
    locationAnnouncement.status === 201 && Boolean(mayaLocationNotice) && !sofiaLocationNotice,
    `status ${locationAnnouncement.status}`,
  );

  const invalidTarget = await api(alexTs.cookie, "/api/manage/announcements", {
    method: "POST",
    body: JSON.stringify({
      title: "Invalid target",
      body: "This should not be created.",
      targetType: "LOCATION",
      targetValue: "not-a-location",
    }),
  });
  check("server rejects an unknown announcement target", invalidTarget.status === 400, `status ${invalidTarget.status}`);

  const employeeAnnouncementCreate = await api(maya.cookie, "/api/manage/announcements", {
    method: "POST",
    body: JSON.stringify({ title: "Nope", body: "Should fail", targetType: "ALL" }),
  });
  check(
    "employees cannot create announcements",
    employeeAnnouncementCreate.status === 403,
    `status ${employeeAnnouncementCreate.status}`,
  );

  const dashboardBeforeExpiry = await (
    await fetch(`${BASE}/app`, { headers: { cookie: maya.cookie } })
  ).text();
  const expired = await api(alexTs.cookie, `/api/manage/announcements/${locationAnnouncement.body?.data?.id}/expire`, {
    method: "POST",
    body: "{}",
  });
  const dashboardAfterExpiry = await (
    await fetch(`${BASE}/app`, { headers: { cookie: maya.cookie } })
  ).text();
  check(
    "expired announcements disappear from the employee feed",
    expired.status === 200 &&
      dashboardBeforeExpiry.includes("Downtown team huddle") &&
      !dashboardAfterExpiry.includes("Downtown team huddle"),
    `status ${expired.status}`,
  );

  const disableReminder = await api(maya.cookie, "/api/notifications/preferences", {
    method: "PATCH",
    body: JSON.stringify({ type: "SHIFT_REMINDER", enabled: false }),
  });
  const disableCritical = await api(maya.cookie, "/api/notifications/preferences", {
    method: "PATCH",
    body: JSON.stringify({ type: "TIME_OFF_REJECTED", enabled: false }),
  });
  check(
    "preferences allow optional types and block critical ones",
    disableReminder.status === 200 && disableReminder.body?.data?.inAppEnabled === false && disableCritical.status === 400,
    `optional ${disableReminder.status} critical ${disableCritical.status}`,
  );

  const upcomingShift = await prisma.shift.findFirst({
    where: {
      organizationId: mayaEmployee.organizationId,
      status: "SCHEDULED",
      startAt: { gt: new Date(), lte: new Date(Date.now() + 24 * 3_600_000) },
      employeeId: { not: mayaEmployee.id },
    },
    orderBy: { startAt: "asc" },
  });

  const firstRun = await api(alexTs.cookie, "/api/manage/notifications/run", {
    method: "POST",
    body: "{}",
  });
  const reminderCountBefore = upcomingShift
    ? await prisma.notification.count({
        where: { type: "SHIFT_REMINDER", relatedEntityId: upcomingShift.id },
      })
    : 0;
  // One reminder per configured lead window that already applies (24h and/or 2h).
  const expectedReminders = upcomingShift
    ? [24, 2].filter(
        (lead) => (upcomingShift.startAt.getTime() - Date.now()) / 3_600_000 <= lead,
      ).length
    : 0;
  const mayaReminderCount = await prisma.notification.count({
    where: { type: "SHIFT_REMINDER", employeeId: mayaEmployee.id },
  });
  check(
    "reminder job creates one reminder per shift and lead, and respects preferences",
    firstRun.status === 200 && reminderCountBefore === expectedReminders && mayaReminderCount === 0,
    `status ${firstRun.status} reminders ${reminderCountBefore}/${expectedReminders} maya ${mayaReminderCount}`,
  );

  const secondRun = await api(alexTs.cookie, "/api/manage/notifications/run", {
    method: "POST",
    body: "{}",
  });
  check(
    "running the reminder job twice does not double-send",
    secondRun.status === 200 && secondRun.body?.data?.reminders?.created === 0,
    `created ${secondRun.body?.data?.reminders?.created}`,
  );

  await Promise.all([
    api(alexTs.cookie, "/api/manage/notifications/run", { method: "POST", body: "{}" }),
    api(alexTs.cookie, "/api/manage/notifications/run", { method: "POST", body: "{}" }),
  ]);
  const reminderCountAfter = upcomingShift
    ? await prisma.notification.count({
        where: { type: "SHIFT_REMINDER", relatedEntityId: upcomingShift.id },
      })
    : 0;
  check(
    "concurrent reminder runs still produce exactly one notification per lead",
    reminderCountAfter === expectedReminders,
    `reminders ${reminderCountAfter}/${expectedReminders}`,
  );

  const timeOffType = await prisma.timeOffType.findFirst({
    where: { organizationId: mayaEmployee.organizationId },
  });
  const cnFutureStart = new Date(Date.now() + 50 * 86_400_000).toISOString().slice(0, 10);
  const cnFutureEnd = new Date(Date.now() + 51 * 86_400_000).toISOString().slice(0, 10);
  const submittedTimeOff = await api(maya.cookie, "/api/time-off", {
    method: "POST",
    body: JSON.stringify({ typeId: timeOffType.id, startDate: cnFutureStart, endDate: cnFutureEnd, note: "Smoke test." }),
  });
  const managerTimeOffNotice = await prisma.notification.findFirst({
    where: {
      type: "TIME_OFF_SUBMITTED",
      relatedEntityId: submittedTimeOff.body?.data?.id,
    },
  });
  check(
    "a time-off submission notifies managers",
    submittedTimeOff.status === 201 && Boolean(managerTimeOffNotice),
    `status ${submittedTimeOff.status}`,
  );

  const swatNotice = await prisma.notification.findFirst({
    where: { type: "SWAP_UPDATE", deliveryStatus: "DELIVERED" },
  });
  check("swap events are delivered through the new pipeline", Boolean(swatNotice));

  const preferencesPage = await (
    await fetch(`${BASE}/app/notifications/preferences`, { headers: { cookie: maya.cookie } })
  ).text();
  check(
    "notification preferences page renders toggles",
    preferencesPage.includes("Notification preferences") && preferencesPage.includes("Shift reminder"),
  );

  const managerAnnouncementsPage = await (
    await fetch(`${BASE}/app/manage/announcements`, { headers: { cookie: alexTs.cookie } })
  ).text();
  check(
    "manager announcement page renders targeting options",
    managerAnnouncementsPage.includes("New announcement") && managerAnnouncementsPage.includes("By location"),
  );

  const employeeOnAnnouncements = await fetch(`${BASE}/app/manage/announcements`, {
    headers: { cookie: maya.cookie },
    redirect: "manual",
  });
  check(
    "employee is redirected away from the manager announcement page",
    employeeOnAnnouncements.status >= 300 &&
      employeeOnAnnouncements.status < 400 &&
      (employeeOnAnnouncements.headers.get("location") ?? "").endsWith("/app"),
    `status ${employeeOnAnnouncements.status}`,
  );

  console.log(`\n${passed} passed, ${failed} failed\n`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
