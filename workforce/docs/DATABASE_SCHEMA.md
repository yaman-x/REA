# Database Schema — REA Workforce

Provider: **PostgreSQL** via Prisma. The schema has versioned migrations in
`prisma/migrations/` and is applied with `prisma migrate deploy`. Enum-like
columns store strings; canonical values live in `src/lib/domain.ts` and
`src/lib/timesheet.ts`.

## Entities

### Organization
Tenant root. `name`, `timezone` (fallback display zone).

### Location
Belongs to an organization. `name`, `address`, `timezone` (IANA).
Unique on `(organizationId, name)`.

### Department / Position
Organization-level lookup tables. A position carries a `color` used by shift
cards. Both unique on `(organizationId, name)`.

### User
Authentication identity: `email` (unique), `passwordHash` (scrypt), `name`,
`role` (`EMPLOYEE | MANAGER | ADMIN`), `lastLoginAt`, `organizationId`.
A user may own exactly one `Employee`.

### Employee
Employment record owned by the organization.

| Field | Notes |
| --- | --- |
| `employeeCode` | Unique per organization, shown as "Employee ID" |
| `firstName`, `lastName`, `email`, `phone` | Contact details (email/phone are employee-editable) |
| `hireDate`, `employmentType`, `status` | Administrative fields |
| `displayTimezone` | Optional override for display |
| `primaryLocationId`, `departmentId`, `positionId`, `managerId` | Assignments |
| `userId` | Nullable link to the sign-in identity |

Indexes: `(organizationId, status)`, `primaryLocationId`.
Manager is a self-relation (`EmployeeManager`).

### EmployeeLocation
Many-to-many location assignments with `isPrimary`. Unique on
`(employeeId, locationId)`. Drives location-scoped authorization.

### Schedule
One published/draft package per location-week. `weekStart`, `status`
(`DRAFT | PUBLISHED`), `publishedAt`. Unique on `(locationId, weekStart)`.

### Shift
The central scheduling record.

| Field | Notes |
| --- | --- |
| `businessDate` | `YYYY-MM-DD` in the shift's timezone (indexed) |
| `timezone` | IANA zone of the location |
| `startAt`, `endAt` | Absolute UTC instants; `endAt` may be the next business date |
| `breakMinutes` | Unpaid break |
| `status` | `SCHEDULED | CANCELLED` |
| `managerNotes` | **Internal only** — never selected for employee pages |
| `employeeNote` | Employee-visible note |
| `availabilityStatus` | `UNCHECKED | OK | CONFLICT | OVERRIDDEN` — last scheduler check |
| `availabilityNote` | Manager's override reason, when one was recorded |
| `availabilityCheckedAt` | When the last availability check ran |
| `publishedAt` | `NULL` until the schedule is published |
| `revision` | Incremented on every swap reassignment; used for optimistic concurrency |

Indexes: `(employeeId, startAt)`, `(employeeId, businessDate)`,
`(organizationId, businessDate)`.

### AttendanceRecord
One attendance session, normally tied to one published shift.

| Field | Notes |
| --- | --- |
| `businessDate`, `timezone` | Grouping date and IANA zone of the session |
| `scheduledStartAt`, `scheduledEndAt` | Snapshot of the schedule at clock-in; later schedule edits cannot rewrite history |
| `clockInAt`, `clockOutAt` | Absolute UTC instants; `clockOutAt` NULL means an open session |
| `breakMinutes` | Unpaid break total, recalculated from break rows on the server |
| `paidBreakMinutes` | Paid break total; stays in net working time |
| `source` | `WEB | KIOSK | IMPORT | CORRECTION` |
| `clockInNote`, `clockOutNote`, `note` | Optional, employee-visible |
| `revision` | Incremented by clock-out and by every applied correction |

Unique on `shiftId` (one session per shift; multiple NULLs stay valid for
imports). Indexes: `(employeeId, clockInAt)`, `(employeeId, businessDate)`,
`(organizationId, businessDate)`, `(organizationId, clockOutAt)`.

### AttendancePolicy
One row per organization, created with defaults on first read:

| Field | Default | Meaning |
| --- | --- | --- |
| `earlyClockInMinutes` | `15` | How early a clock-in is accepted |
| `graceMinutes` | `5` | Late-arrival grace after the scheduled start |
| `earlyDepartureGraceMinutes` | `5` | Early-departure grace before the scheduled end |
| `missedClockInMinutes` | `45` | When a missing clock-in becomes an exception |
| `missingClockOutMinutes` | `90` | When an open session becomes a missing clock-out |
| `absenceAfterMinutes` | `240` | Absence is reported only after this window |
| `verificationMode` | `NONE` | `NONE` or `LOCATION` (server-checked workplace choice; no GPS) |

### BreakType / AttendanceBreak
`BreakType` is organization-configured (`name`, `paid`, `isActive`, unique per
organization). `AttendanceBreak` belongs to one session and records
`startedAt`, nullable `endedAt` (NULL = active break) and the break type.
Break history is never deleted when a session closes: an open break is closed at
the clock-out instant.

### AttendanceCorrection
Employee request to fix a punch: `attendanceId`, `field`
(`CLOCK_IN | CLOCK_OUT | BREAK_START | BREAK_END`), optional `breakId` and
`breakTypeId`, `originalValue` (NULL when the punch was missing), `proposedValue`,
`reason` (`FORGOT_PUNCH | WRONG_TIME | SYSTEM_ERROR | OTHER`), `explanation`,
`status` (`PENDING | APPROVED | REJECTED | CANCELLED`), reviewer fields and
`decisionNote`. `originalValue` is never overwritten, so the pre-correction value
remains readable after approval.

### AttendanceCorrectionEvent
Append-only audit trail: `correctionId`, `action`
(`SUBMITTED | APPROVED | REJECTED`), `actorName`, `actorRole`, `note`,
`createdAt`. Actor identity comes from the server session.

### Availability
Recurring weekly pattern: one row per employee per `dayOfWeek` (0 = Sunday),
`isAvailable`, `startMinute`, `endMinute` (minutes from midnight in the
employee's display timezone). Unique on `(employeeId, dayOfWeek)`.

### AvailabilityException
Dated override with `isAvailable`, optional window and `note`. Unique on
`(employeeId, date)`.

### TimeOffType
Organization-configured request types (Vacation, Sick leave, Personal…).

### TimeOffRequest
`typeId`, `startDate`/`endDate` (business dates), `note`, `status`
(`PENDING | APPROVED | REJECTED | CANCELLED`), `reviewerId`, `reviewerName`,
`reviewedAt`, `reviewNote` (manager's note, visible to the employee).
Overlapping active requests are rejected by the API, not by a constraint.

### TimeOffRequestEvent
Append-only audit trail for a request: `requestId`, `action`
(`SUBMITTED | APPROVED | REJECTED | CANCELLED`), `actorName`, `actorRole`,
`note`, `createdAt`. The actor is taken from the server session, never from a
request body. Indexed on `(requestId, createdAt)`.

### SchedulingPolicy
One row per organization (`organizationId` unique), created with defaults on
first read:

| Field | Default | Meaning |
| --- | --- | --- |
| `availabilityEnforcement` | `STRICT` | `STRICT` blocks conflicts, `WARN` reports them, `OFF` ignores availability |
| `allowOverride` | `true` | Whether a manager may save a conflicting assignment |
| `requireOverrideNote` | `true` | Overrides need a non-blank reason |
| `timeOffBlocksAssignment` | `true` | Approved leave counts as a conflict |
| `minimumStaffPerDay` | `2` | Published headcount below this is a staffing shortage |
| `minimumRestMinutes` | `600` | Minimum gap before and after a swap assignment; `0` disables |
| `maxWeeklyMinutes` | `0` | Weekly scheduled minute cap for a swap replacement; `0` disables |

### ShiftSwapRequest
`requestType` (`GIVE_AWAY | DIRECT_EXCHANGE | MANAGER_REPLACEMENT`),
`requesterEmployeeId`, `shiftId` (the shift being given up),
`replacementEmployeeId` (null for an open give-away), `exchangeShiftId` (direct
exchange only), `status`
(`PENDING | ACCEPTED | APPROVED | REJECTED | CANCELLED`), `note`, `respondedAt`,
`reviewerId`, `reviewerName`, `reviewedAt`, `reviewNote`, `completedAt`.
Indexes cover requester, replacement, organization, type, offered shift and
exchange shift.

### ShiftSwapEvent
Append-only audit trail for a swap request: `requestId`, `action`
(`SUBMITTED | ACCEPTED | DECLINED | CANCELLED | APPROVED | REJECTED`),
`actorName`, `actorRole`, `note`, `createdAt`.

### ShiftAssignmentHistory
Immutable record of every swap-driven assignment change: `organizationId`,
`shiftId`, `swapRequestId`, previous and new employee IDs and names, `action`
(`REASSIGNED | EXCHANGED | MANAGER_REPLACEMENT`), `shiftRevision`, `actorUserId`,
`actorName`, `note`, `createdAt`. Rows are never updated or deleted by
application code.

### Notification
Per-employee inbox: `type`, `title`, `body`, optional `href`, `readAt`.
Indexes: `(employeeId, readAt)`, `(employeeId, createdAt)`.

### Announcement
Organization or location scoped (`locationId` nullable), `title`, `body`,
`authorName`, `expiresAt`.

### Session
Hashed session token (`tokenHash` unique), `userId`, `expiresAt`, `userAgent`.
Deleting the row invalidates the session.

## Invariants

1. Every employee-owned row carries `organizationId`; queries always filter it.
2. Employees see a shift only when `publishedAt != null` and the parent schedule
   is `PUBLISHED`.
3. `businessDate` is computed in the shift timezone; it is never derived from the
   server clock or the browser.
4. `endAt > startAt` always holds; overnight shifts are represented by an
   `endAt` on the following calendar day.
5. `managerNotes` is never projected into an employee-facing query.
6. Employees can withdraw only `PENDING` time-off and `PENDING`/`ACCEPTED` swaps.
7. Manager reads are scoped by the manager's `organizationId`; manager mutations
   resolve the target with `{ id, organizationId }` so a foreign ID yields 404.
8. `TimeOffRequestEvent` and `ShiftSwapEvent` rows are never updated or deleted
   by application code.
9. `ShiftAssignmentHistory` rows are append-only. A swap never deletes the
   previous assignment; it records it and increments `Shift.revision`.
10. A swap approval updates every affected shift with a filter on the expected
    `employeeId` and `revision`. A mismatch rolls back the transaction.
11. `Shift.availabilityStatus` is a cached result of `evaluateShiftAvailability`;
   the live manager board recomputes it, so stale cache can never hide a conflict.
12. A shift has at most one `AttendanceRecord` (unique `shiftId`). An employee
   has at most one open session; the clock-out update is conditional on
   `clockOutAt = NULL` and the expected `revision`. The database also enforces
   it with the partial unique index
   `AttendanceRecord_one_open_per_employee` (`employeeId WHERE clockOutAt IS NULL`),
   and `AttendanceBreak_one_active_per_session`
   (`attendanceId WHERE endedAt IS NULL`). Prisma cannot express partial indexes,
   so they live in `prisma/migrations/20261210150000_audit_hardening`.
13. Attendance totals are stored in minutes and recomputed on the server from
   break rows: `breakMinutes` (unpaid) and `paidBreakMinutes`.
14. `AttendanceCorrection.originalValue` and the correction events are
   append-only. Approval changes the attendance row, never the audit record.
15. Attendance reads and writes are scoped by `organizationId` and, for
   employees, by the session `employeeId`.
16. A shift (and an exchange shift) has at most one open swap request, enforced
    by the partial unique indexes `ShiftSwapRequest_one_open_per_shift` and
    `ShiftSwapRequest_one_open_per_exchange`
    (`WHERE status IN ('PENDING','ACCEPTED')`), added in
    `prisma/migrations/20261210153000_one_open_swap_per_shift`.

## Phase 13 — timesheets

### `pay_periods`
`organizationId`, inclusive `startDate` / `endDate` (YYYY-MM-DD calendar dates),
`status` (`OPEN` | `CLOSED`), `closedAt`. Unique on
`(organizationId, startDate, endDate)`.

### `overtime_policies`
Versioned rules: `name`, `dailyThresholdMinutes` (nullable),
`weeklyThresholdMinutes` (nullable), `multiplier`, `roundingRule`,
`graceMinutes`, `breakDeductionRule`, `overnightBusinessDateRule`,
`gapThresholdMinutes`, `effectiveFrom`, `effectiveTo` (nullable, exclusive).
Indexed on `(organizationId, effectiveFrom)`.

### `timesheet_entries`
One row per `(employeeId, payPeriodId, businessDate)`. Stores
`sourceAttendanceIds` (`text[]`), `regularMinutes`, `overtimeMinutes`,
`breakMinutesDeducted`, `status` (`DRAFT` | `PENDING_REVIEW` | `APPROVED` |
`REJECTED`), `calculationVersion`, `policyId`, `policySnapshot` (JSON text),
missing-punch and long-gap flags, employee flag note, approval/rejection and
reopen timestamps. The unique key is what makes recalculation idempotent.

### `timesheet_audit_log`
Append-only: `timesheetEntryId`, `actorId`, `actorName`, `action`
(`CALCULATED` | `CORRECTED` | `APPROVED` | `REJECTED` | `REOPENED` | `FLAGGED`),
`fieldChanged`, `oldValue`, `newValue`, `reason`, `createdAt`.

### Timesheet invariants

16. A timesheet row never stores punches. Its `sourceAttendanceIds` must point at
    the attendance records used to calculate it.
17. `policySnapshot` is written at calculation time, so editing a policy later
    cannot rewrite the history of an existing entry.
18. An `APPROVED` entry cannot be edited or recalculated. Reopening needs a
    reason and writes an audit row.
19. Recalculation upserts on the unique key and skips approved rows, so running
    it twice changes no hours.

## Phase 14 — notifications and communication

### `notifications` (extended)
Existing columns plus `payload` (JSON text), `relatedEntityType`,
`relatedEntityId`, `dedupeHash`, `deliveryStatus` (`PENDING` | `DELIVERED` |
`FAILED`, default `PENDING`), `deliveredAt`, `attempts`, `lastError`,
`nextAttemptAt`. Indexed on `(organizationId, employeeId, createdAt)`,
`(organizationId, deliveryStatus, nextAttemptAt)` and
`(organizationId, relatedEntityType, relatedEntityId)`. `employeeId` stays the
recipient; every recipient is an employee.

### `notification_dedup_keys`
`recipientUserId`, `type`, `relatedEntityId`, `versionHash`, `createdAt`. Unique
on `(recipientUserId, type, relatedEntityId, versionHash)`. Inserted with
`ON CONFLICT DO NOTHING`; a notification is only written when the insert wins.

### `notification_delivery_log`
`notificationId`, `attemptNumber`, `status`, `errorMessage`, `attemptedAt`.
Append-only; one row per attempt, indexed on `(notificationId, attemptedAt)`.
Attempt numbering restarts after a manual retry; the timestamps keep the order.

### `notification_preferences`
`userId`, `notificationType`, `inAppEnabled`. Unique on
`(userId, notificationType)`. A future channel adds a column (or a channel
column keyed row), not a new table.

### `announcements` (extended)
Adds `authorId` (nullable), `targetType` (`ALL` | `ROLE` | `LOCATION`, default
`ALL`), `targetValue` (role name or location id), `updatedAt`.

### Notification invariants

20. A notification row is written in the same transaction as the action that
    causes it (time-off submit/review), or after the state change in the same
    request (swaps, attendance, timesheets). No external delivery call is made
    inside a transaction.
21. The dedup unique key is the only duplicate guard. Application checks are
    advisory.
22. `FAILED` is terminal until a manager retries; a retry resets attempts and
    keeps the delivery log.
23. Target `ROLE` must be a known role and `LOCATION` must belong to the same
    organization. Both are validated on the server.

### Shift invariants (migration `20261210160000_shift_no_overlap`)

24. One employee cannot hold two `SCHEDULED` shifts whose `[startAt, endAt)`
    ranges overlap. A partial GiST exclusion constraint
    (`shift_employee_no_overlap`) enforces this with `btree_gist`; `CANCELLED`
    shifts are exempt. The API returns 409 `double_booking` when it catches the
    violation, and the database rejects a writer that bypasses the API.
25. `endAt` must be later than `startAt` (`shift_ends_after_start` check).
26. An edit carries an `expectedRevision`; the row is updated only when its
    `revision` still matches, so one manager cannot overwrite another's change.
    A successful edit increments `revision`.

`startAt` and `endAt` are `TIMESTAMP(3)` holding UTC instants, which is why the
constraint uses `tsrange`, not `tstzrange`.
