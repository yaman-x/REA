# API Specification — REA Workforce

Every route handler is session-authenticated unless stated otherwise. Identity is
derived from the `wf_session` cookie — no endpoint accepts an employee ID from
the client.

## Envelope

Success:

```json
{ "ok": true, "data": { … } }
```

Failure:

```json
{
  "ok": false,
  "error": {
    "message": "Human readable summary",
    "code": "validation_failed",
    "fieldErrors": { "startDate": "Required" }
  }
}
```

Codes: `unauthenticated` (401), `forbidden` (403), `not_found` (404),
`validation_failed` (400), `conflict`/`duplicate_request`/`not_cancellable` (409),
`availability_conflict`/`swap_invalid`/`already_processed`/`assignment_changed`
(409), `rate_limited` (429), `internal_error` (500).

Availability and swap conflicts include `error.details.conflicts` (code,
message, optional shiftId) and, for swaps, `offeredConflicts` and
`exchangeConflicts`.

All handlers run through `withErrorHandling`, which converts thrown `ApiError`s
into this shape. Unexpected errors are logged server-side and never leak details.

---

## Authentication

### `POST /api/auth/login`
Public.

Body: `{ "email": string, "password": string }`

- 200 → `{ "redirectTo": "/app" }`, sets `wf_session`.
- 401 `invalid_credentials` for unknown email, bad password, missing employee
  record, or terminated employment (identical message — no user enumeration).
- 429 `rate_limited` after 8 attempts per IP+email in 15 minutes.

### `POST /api/auth/logout`
Deletes the session row and clears the cookie. Returns `{ "signedOut": true }`.

---

## Time off

### `POST /api/time-off`
Body: `{ "typeId": string, "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "note"?: string }`

Validation:
- dates valid, `startDate <= endDate`, range ≤ 60 days, `endDate >= today`;
- `typeId` must belong to the employee's organization;
- note ≤ 500 characters;
- no overlapping `PENDING`/`APPROVED` request (409 `overlapping_request`).

201 → `{ id, status: "PENDING", typeName, startDate, endDate }`.

### `POST /api/time-off/:id/cancel`
Owner only; only `PENDING`. 200 → `{ id, status: "CANCELLED" }`.
Foreign or unknown ID → 404. Non-pending → 409 `not_cancellable`.

---

## Shift swaps (employee)

All swap rules live in `src/lib/swap-engine.ts`; the server applies them at
creation, at employee acceptance and again at manager approval. A request is
never approved because a client sent `accept`.

### `GET /api/swaps`
Returns requests where the caller is the requester or the replacement.
200 → `{ requests: [...] }` with shift, exchange shift, status, notes and dates.

### `POST /api/swaps`
Body:

```json
{
  "shiftId": "string",
  "requestType": "GIVE_AWAY | DIRECT_EXCHANGE",
  "replacementEmployeeId": "string | null",
  "exchangeShiftId": "string | null",
  "note": "string | null"
}
```

Rules:

- the shift must belong to the caller, be `SCHEDULED`, future and published;
- the offered shift and any exchange shift must have no other open request;
- direct exchange requires a colleague and one of that colleague's published,
  future shifts;
- a targeted request is validated immediately. An open give-away is validated
  when an eligible colleague claims it;
- location, position, department, availability, approved leave, overlap, rest
  and weekly hours are checked on the server.

201 → `{ id, status, requestType, message }`. Validation failure → 409
`swap_invalid` with conflict details. Offer of a foreign shift → 404.

### `GET /api/swaps/eligible?shiftId=`
Lists colleagues who pass every rule for the caller's shift, plus the shifts
each colleague can offer in return. 200 → `{ shift, colleagues }`.

### `POST /api/swaps/:id/respond`
Body: `{ "action": "accept" | "decline" }`

- targeted requests: only the named replacement may respond;
- open give-aways: any eligible colleague may claim; the first claim wins;
- `accept` runs the full validation inside the transaction. A conflict returns
  409 `swap_invalid` and does not change the request;
- `decline` is allowed only for a targeted request.

200 → `{ id, status, message }`.

### `POST /api/swaps/:id/cancel`
Requester only; `PENDING` or `ACCEPTED`. 200 → `{ id, status: "CANCELLED" }`.
The replacement employee is notified when one exists.

---

## Availability

### `PUT /api/availability`
Body: `{ "days": [{ "dayOfWeek": 0-6, "isAvailable": boolean, "startMinute": number|null, "endMinute": number|null }, …] }`

Exactly seven entries, one per weekday. Available days need `0 <= start < end <= 1440`.
Replaces the employee's recurring pattern in one transaction.
200 → `{ saved: true, days: 7, message }`.

### `POST /api/availability/exceptions`
Body: `{ "date": "YYYY-MM-DD", "isAvailable": boolean, "startMinute"?: number, "endMinute"?: number, "note"?: string }`

Date must be today or later and at most one year ahead; upserts on
`(employeeId, date)`. 201 → `{ id, date }`.

### `POST /api/availability/exceptions/:id/delete`
Own exceptions only. 200 → `{ deleted: true }`.

---

## Notifications

### `POST /api/notifications/:id/read`
Own notifications only (404 otherwise). Idempotent. 200 → `{ id, read: true }`.

### `POST /api/notifications/read-all`
Marks every unread notification for the caller. 200 → `{ updated: number }`.

---

## Profile

### `PATCH /api/profile`
Accepted: `phone`, `email`, `displayTimezone`, `avatarUrl`.

- `phone` — optional, ≤ 40 chars, digits/space/`+()-.`
- `email` — optional contact email (does not change the sign-in address)
- `displayTimezone` — must be a valid IANA zone; `null` clears the override
- `avatarUrl` — only `null`/`""` is accepted: no file storage is configured

Any other field (position, department, status, role, organization, pay,
permissions) is ignored; a request containing only unsupported fields returns 400
`validation_failed`. 200 → `{ phone, email, displayTimezone, message }`.

---

## Attendance (employee)

Identity always comes from the session. There is no employee ID in any body.

### `GET /api/attendance`
Alias of `GET /api/attendance/corrections`. Returns the caller's open session,
last-30-day summary, history with server-calculated metrics and status, and the
number of pending corrections.

### `POST /api/attendance/clock-in`
Body: `{ "shiftId": string, "locationId"?: string, "note"?: string }`

Rules:

- the shift must belong to the caller, be `SCHEDULED`, published and in a
  published schedule;
- clock-in opens `earlyClockInMinutes` before the start and closes at the shift
  end;
- an approved time-off day blocks clock-in (`approved_time_off`);
- one session per shift (`already_clocked_in`) and at most one open session per
  employee (`session_open`);
- `locationId` is required only when the organization uses `LOCATION`
  verification, and it must be one of the employee's assigned locations.

201 → `{ attendanceId, shiftId, clockInAt, businessDate, message }`.
Errors: 404 `not_found`, 409 `shift_cancelled`, `schedule_locked`, `too_early`,
`shift_ended`, `approved_time_off`, `already_clocked_in`, `session_open`,
403 `location_forbidden`.

### `POST /api/attendance/clock-out`
Body: `{ "note"?: string }`

Closes the caller's open session, closes any active break at the same instant,
recalculates paid/unpaid break minutes, and returns the server-calculated
working time. Conditional update on `clockOutAt = NULL` and `revision`.

200 → `{ attendanceId, clockOutAt, workedMinutes, unpaidBreakMinutes,
paidBreakMinutes, message }`. 409 `not_clocked_in` or `already_clocked_out`.

### `POST /api/attendance/breaks/start`
Body: `{ "breakTypeId": string }`

Requires an open session. Only one active break is allowed. The break type must
be an active type of the caller's organization.
201 → `{ breakId, breakType, startedAt, message }`. 409 `not_clocked_in`,
`break_active`.

### `POST /api/attendance/breaks/end`
Ends the caller's active break. 200 → `{ breakId, breakType, startedAt, endedAt,
minutes, message }`. 409 `not_clocked_in` or `no_active_break`.

### `GET /api/attendance/corrections`
Open session, summary, history and pending count for the caller.

### `POST /api/attendance/corrections`
Body:

```json
{
  "attendanceId": "string",
  "field": "CLOCK_IN | CLOCK_OUT | BREAK_START | BREAK_END",
  "proposedValue": "ISO-8601 instant",
  "reason": "FORGOT_PUNCH | WRONG_TIME | SYSTEM_ERROR | OTHER",
  "explanation": "string | null",
  "breakId": "string | null",
  "breakTypeId": "string | null"
}
```

The record must belong to the caller. A future value, a clock-out before the
clock-in or a break end before its start returns 400 `validation_failed`. One
pending request per record (`correction_pending`). Creates the request, a
`SUBMITTED` audit event and notifies the employee's manager when one is set.
201 → `{ correctionId, status, message }`.

---

## Manager attendance (`MANAGER` / `ADMIN` only)

All reads filter by the manager's `organizationId`; foreign or unknown IDs
return 404.

### `GET /api/manage/attendance`
Query: `date` (default today), `locationId`, `departmentId`, `employeeId`,
`positionId`, `status`.

200 → `{ date, summary, policy, rows, options }`. Each row combines the scheduled
shift, the attendance session, breaks, server metrics, derived status and
exceptions. The summary counts working, on break, not clocked in, late, missing
clock-outs and pending corrections from those rows.

### `GET /api/manage/attendance/:id`
200 → `{ record, metrics, status, exceptions, corrections }` for one session,
including break history and the full correction timeline.

### `GET /api/manage/attendance/corrections?status=PENDING|APPROVED|REJECTED|all`
200 → `{ status, counts, rows }` with employee, session, original value,
proposal, reason and events.

### `POST /api/manage/attendance/corrections/:id/review`
Body: `{ "action": "approve" | "reject", "note"?: string }`

- pending only (`already_processed`); the reviewer cannot review their own
  correction (`self_review`);
- approve, in one transaction: claim the request, apply the corrected timestamp
  (or create/close the break), recalculate break totals, increment
  `AttendanceRecord.revision`, write an `APPROVED` audit event and notify the
  employee. The original value stays on the request;
- reject writes the status, reviewer, note, a `REJECTED` event and a
  notification; the attendance record does not change.

200 → `{ correctionId, status, applied, message }`.

### `PATCH /api/manage/attendance/policy`
Body (at least one): `earlyClockInMinutes`, `graceMinutes`,
`earlyDepartureGraceMinutes`, `missedClockInMinutes`, `missingClockOutMinutes`,
`absenceAfterMinutes` (0–1440 whole minutes) and `verificationMode`
(`NONE | LOCATION`). Upserts the organization's attendance policy.

### `POST /api/manage/attendance/alerts`
Sends today's missed clock-in and missing clock-out alerts to the affected
employees and one summary notification to the manager. Identical alerts are
suppressed for 12 hours (employee) and 1 hour (manager). No background job or
external service is used.
200 → `{ date, exceptions, notified, summarySent, message }`.

### `GET /api/manage/attendance/report?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv`
JSON by default: rows per scheduled shift plus per-day totals (sessions, worked
minutes, paid/unpaid break minutes, late, early, absent, missed clock-in,
missing clock-out). `format=csv` returns `text/csv` with one row per shift.
Filters: `locationId`, `departmentId`, `employeeId`, `positionId`.

---

## Manager swap management (`MANAGER` / `ADMIN` only)

All manager routes return 401 without a session and 403 for an employee session.
Targets are resolved with `{ id, organizationId }`; another tenant's ID is 404.
The manager scope in this build is the whole organization. Per-location manager
scoping is not modelled in Phases 1–10.

### `GET /api/manage/swaps`
Query: `status=open|PENDING|ACCEPTED|APPROVED|REJECTED|CANCELLED|all`,
`locationId`, `departmentId`, `employeeId`, `from`, `to`.

200 → `{ items, filters, counts, options }`. Each item contains the request, the
offered and exchange shifts, both employees' availability and upcoming shifts,
the validation result and the event timeline.

### `GET /api/manage/swaps/:id`
200 → one swap detail with the same validation and employee context.
Foreign or unknown ID → 404.

### `POST /api/manage/swaps/:id/review`
Body: `{ "action": "approve" | "reject", "note"?: string }`

Reject: `PENDING` or `ACCEPTED`; writes status, reviewer, note, event and
notifications. The shift does not change.

Approve, in one transaction:

1. claim the request with `status = ACCEPTED` → `APPROVED`;
2. re-run every scheduling rule against the latest data;
3. update each shift with a filter on the expected `employeeId` and `revision`;
4. write `ShiftAssignmentHistory` rows, an approval event and notifications;
5. commit, or roll everything back.

A lost claim, a concurrent assignment change or a failed rule returns 409:
`already_processed`, `assignment_changed` or `swap_invalid` with conflicts.

200 → `{ requestId, status, shiftIds, message }`.

### `POST /api/manage/swaps/replace`
Body: `{ "shiftId": string, "replacementEmployeeId": string, "note"?: string }`

Manager-assisted replacement. Creates an accepted `MANAGER_REPLACEMENT` request
and applies the same approval transaction. Only published, future shifts are
eligible. 201 → `{ requestId, status: "APPROVED", shiftIds, message }`.

### `GET /api/manage/swaps/eligible?shiftId=`
Eligible replacement employees for the shift, using the same validation rules.

---

## Manager time off (`MANAGER` / `ADMIN` only)

### `POST /api/manage/time-off/:id/review`
Body: `{ "action": "approve" | "reject", "note"?: string }`

- action is required; note ≤ 500 characters;
- the request must be `PENDING` (otherwise 409 `already_reviewed`);
- a manager cannot review their own request (409 `self_review`);
- transaction writes status, `reviewerId`, `reviewerName`, `reviewedAt`,
  `reviewNote`, a `TimeOffRequestEvent`, and a notification to the employee.

200 → `{ id, status, reviewNote, reviewerName, reviewedAt, message }`.

### `PATCH /api/manage/settings`
Body (at least one):

```json
{
  "availabilityEnforcement": "STRICT | WARN | OFF",
  "allowOverride": true,
  "requireOverrideNote": true,
  "timeOffBlocksAssignment": true,
  "minimumStaffPerDay": 2,
  "minimumRestMinutes": 600,
  "maxWeeklyMinutes": 0
}
```

`minimumRestMinutes` is 0–1440. `maxWeeklyMinutes` is 0–10080; `0` disables the
cap. Upserts the organization's `SchedulingPolicy`. 200 → `{ policy, message }`.

### `POST /api/manage/shifts/:id/availability-check`
Body: `{ "override": true, "note": "reason" }` (both optional).

Re-evaluates one shift against the employee's recurring availability, dated
exceptions and approved time off, then applies the organization policy:

| Mode | Conflicts | Result |
| --- | --- | --- |
| `STRICT` | any | 409 unless a valid override is supplied |
| `WARN` | any | 200 with `status: CONFLICT` |
| `OFF` | any | 200 with `status: OK` |

The result is stored on the shift (`availabilityStatus`, `availabilityNote`,
`availabilityCheckedAt`) even when blocked. A blank override note is a 400 when
the policy requires one. 200 → `{ shiftId, status, allowed, overrideApplied,
conflicts, mode, message }`.

## Employee management (`MANAGER` / `ADMIN` only)

Every route resolves the organization from the session and filters by it. A
foreign id returns 404 and changes nothing.

### `GET /api/manage/employees`
Query: `status`, `locationId`, `departmentId`, `search`, `page` (default 1),
`perPage` (default 50, max 100). 200 → `{ rows, total, page, perPage,
pageCount, options: { locations, departments, positions } }`.

### `GET /api/manage/employees/:id`
200 → one employee with location, department, position, manager, login role,
locations, weekly availability and dated exceptions. 404 when the id is not in
the caller's organization.

### `POST /api/manage/employees`
Body: `employeeCode`, `firstName`, `lastName` (required), `email`, `phone`,
`hireDate` (YYYY-MM-DD), `employmentType` (`FULL_TIME` | `PART_TIME` |
`CONTRACT` | `TEMPORARY`), `status` (`ACTIVE` | `ON_LEAVE` | `TERMINATED`),
`displayTimezone`, `primaryLocationId`, `departmentId`, `positionId`,
`managerId`, and optionally `createLogin: true` with `loginEmail`,
`loginPassword` (10+ characters) and `loginRole`. Referenced ids must belong to
the organization (404). A duplicate employee code or email is 409. 201 → the
created employee.

### `PATCH /api/manage/employees/:id`
Any of the create fields except `createLogin`. An empty body is 400. 200 → the
updated employee. A cross-tenant id is 404.

### `GET /api/manage/employees/export`
200 → `text/csv` with one row per employee in the caller's organization and an
`X-Row-Count` header. `Content-Disposition: attachment`. Employees get 403.

## Schedule builder (`MANAGER` / `ADMIN` only)

### `GET /api/manage/schedules`
Query: `locationId`, `from`, `to`. 200 → `{ schedules }`, newest week first, each
with its location, status, `publishedAt` and shift count.

### `POST /api/manage/schedules`
Body: `{ locationId, weekStart }`. `weekStart` is normalised to the Monday of
that week. A schedule already present for that location and week is 409. 201 →
the draft schedule.

### `POST /api/manage/schedules/:id/publish`
Claims the draft row with a conditional update, stamps `publishedAt` on every
shift that has none, and creates one `SCHEDULE_PUBLISHED` notification per
future shift. Concurrent calls: one publishes, the others return
`{ published: false, alreadyPublished: true }` and create nothing. A foreign id
is 404.

### `GET /api/manage/shifts?scheduleId=`
200 → the schedule with its location and shifts, including manager notes,
revision and availability state. Managers only.

### `POST /api/manage/shifts`
Body: `scheduleId`, `employeeId`, `startAt`, `endAt` (ISO date-times),
`breakMinutes`, optional `departmentId`, `positionId`, `managerNotes`,
`employeeNote`, and optional `override: true, note`. Rules:

- 400 when the shift ends before it starts or is longer than 16 hours;
- 409 `availability_conflict` when the organization policy blocks it and no
  valid override is supplied;
- 409 `double_booking` when the employee already has an overlapping
  `SCHEDULED` shift; the database also enforces this;
- 404 when the schedule, employee, department or position is from another
  organization.

201 → the shift. A shift created on a published schedule notifies the employee
(`SHIFT_ASSIGNED`); a draft schedule stays silent until it is published.

### `GET /api/manage/shifts/:id` and `PATCH /api/manage/shifts/:id`
The patch accepts `startAt`, `endAt`, `breakMinutes`, `departmentId`,
`positionId`, `managerNotes`, `employeeNote` and `expectedRevision`. The update
is conditional on `revision`; a stale value is 409 `revision_conflict`, so one
manager cannot overwrite another. Availability, double booking and the 16-hour
limit are re-checked on every edit. Editing a published shift notifies the
employee (`SHIFT_CHANGED`).

### `POST /api/manage/shifts/:id/cancel`
Claims the scheduled shift conditionally, marks open swap requests for it
`CANCELLED` (with an event), and notifies the employee (`SHIFT_CANCELLED`).
A second cancel is 409.

## Notifications (Phase 14)

Every route is session-scoped to the caller's organization.

Employee:

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/notifications?filter=all\|unread&type=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=` | Own rows only, paginated (`pageSize` 20), returns unread count |
| POST | `/api/notifications/:id/read` | Own row only; another employee's id returns `404` |
| POST | `/api/notifications/read-all` | Marks the caller's unread rows read |
| GET | `/api/notifications/preferences` | Per-type in-app settings plus the critical-type list |
| PATCH | `/api/notifications/preferences` | `{ type, enabled }`; unknown or critical type returns `400` |

Manager (`MANAGER` or `ADMIN`):

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/manage/announcements` | Announcement list for the organization |
| POST | `/api/manage/announcements` | `{ title, body, targetType: "ALL"\|"ROLE"\|"LOCATION", targetValue?, expiresAt? }`; audience resolved server-side; returns `recipients` |
| PATCH | `/api/manage/announcements/:id` | Edit fields and retarget; notifies the new audience |
| POST | `/api/manage/announcements/:id/expire` | Sets `expiresAt` to now |
| GET | `/api/manage/notifications` | Failed deliveries with attempt logs and pending count |
| POST | `/api/manage/notifications/run` | One worker pass scoped to the manager's organisation: queue, reminders, missing clock-out |
| POST | `/api/manage/notifications/:id/retry` | Reset attempts and deliver one row immediately |

A user can only read their own notifications. Employees cannot create
announcements, read notification health or run jobs (`403`). Unknown roles and
locations outside the organization are rejected (`400`). See
[docs/NOTIFICATIONS.md](NOTIFICATIONS.md) for dedupe, retries and targeting.

## Page routes (HTML)

| Route | Purpose |
| --- | --- |
| `/login` | Sign in (redirects to `/app` when already authenticated) |
| `/app` | Dashboard: welcome, next shift + countdown, today, upcoming, week summary, requests, swap summary, announcements |
| `/app/schedule?view=week\|month\|day\|list&date=YYYY-MM-DD` | Schedule views |
| `/app/shifts?scope=upcoming\|completed\|cancelled\|all&from&to&page` | Shift history |
| `/app/shifts/:id` | Shift detail (404 for foreign/unpublished/unknown shifts) |
| `/app/availability` | Weekly availability + dated changes |
| `/app/time-off` | Request form, history, manager review note, cancel |
| `/app/swaps` | Received requests, open offers, sent requests, history |
| `/app/swaps/new?shiftId=…` | Create a give-away or direct exchange |
| `/app/manage` | Manager overview: pending leave, conflicts, shortages, rules |
| `/app/manage/swaps` | Swap queue, filters, review, manager replacement |
| `/app/manage/time-off?filter=pending\|all` | Approval queue with review notes |
| `/app/manage/availability` | Employee availability board, conflicts, overrides |
| `/app/manage/settings` | Scheduling policy editor |
| `/app/manage/attendance` | Live attendance board, corrections, report/CSV, attendance rules |
| `/app/manage/attendance/:id` | One attendance session with breaks and correction history |
| `/app/attendance` | Clock in/out, breaks, history, correction requests |
| `/app/timesheets` | Own timesheets by pay period, totals and discrepancy flags |
| `/app/manage/timesheets` | Timesheet queue, pay periods, overtime policy versions, CSV |
| `/app/manage/timesheets/:id` | Source punches, calculation snapshot, review and audit log |
| `/app/notifications?filter=all\|unread&page` | Notification centre |
| `/app/profile` | Profile and employment information |

Unauthenticated page requests redirect to `/login?next=<path>`.

## Timesheets (Phase 13)

Employee:

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/timesheets` | Own entries grouped by pay period with totals |
| POST | `/api/timesheets/:id/flag` | `{ note }`; own entry only; never changes hours |

Manager (`MANAGER` or `ADMIN`):

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/manage/timesheets?payPeriodId&employeeId&status` | Queue plus summary |
| GET | `/api/manage/timesheets/:id` | Entry, source attendance and audit log |
| PATCH | `/api/manage/timesheets/:id` | `{ regularMinutes?, overtimeMinutes?, breakMinutesDeducted?, reason }`; reason required; blocked when approved or the period is closed |
| POST | `/api/manage/timesheets/:id/approve` | Locks the row; blocked by a missing clock-out or a rejected state |
| POST | `/api/manage/timesheets/:id/reject` | `{ reason }` required |
| POST | `/api/manage/timesheets/:id/reopen` | `{ reason }` required; approved only; audited |
| POST | `/api/manage/timesheets/recalculate` | `{ payPeriodId, employeeId? }`; idempotent; skips approved rows |
| GET | `/api/manage/timesheets/export?payPeriodId&format=csv\|json` | Approved rows only, fixed column set |
| GET/POST | `/api/manage/timesheets/pay-periods` | List or create `{ startDate, endDate }` |
| PATCH | `/api/manage/timesheets/pay-periods/:id` | `{ status: "OPEN"\|"CLOSED" }` |
| GET/POST | `/api/manage/timesheets/policies` | List or create a policy version |
| PATCH | `/api/manage/timesheets/policies/:id` | Update a policy; past entries keep their snapshot |

CSV columns and the calculation rules are documented in
[docs/TIMESHEET_ENGINE.md](TIMESHEET_ENGINE.md).
