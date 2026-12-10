# Development Roadmap

## Phase history

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Repository analysis | Assumed complete in the originating workspace; no artifacts were present in the connected repository (see note below) |
| 2 | Technical architecture | Re-established in this workspace: `SYSTEM_ARCHITECTURE.md` |
| 3 | Environment setup | Next.js 15 + TypeScript + Prisma (SQLite at the time; PostgreSQL from Phase 13), seeded demo data |
| 4 | Database implementation | `prisma/schema.prisma` + `DATABASE_SCHEMA.md` |
| 5 | Authentication and authorization | scrypt credentials, hashed session tokens, server-derived scoping, `PERMISSION_MATRIX.md` |
| 6 | Employee management | Employees, locations, departments, positions, assignments |
| 7 | Scheduling engine | Absolute-instant shifts, business dates, publication rules, `SCHEDULING_ENGINE.md` |
| 8 | Manager dashboard | Partial here: Phase 10 adds the availability board, time-off queue, shortages and rules. Schedule builder and labour cost are still pending |
| 9 | Employee dashboard and experience | **Complete** |
| 10 | Availability and time-off management | **Complete** |
| 11 | Shift swapping and replacement | **Complete in this phase** |
| 12 | Attendance management (clocking, breaks, exceptions, corrections, reports) | **Complete in this phase** |

> **Note on Phases 1–8.** The connected repository (`yaman-x/REA`) is a
> reverse-engineering CLI; none of the earlier phase artifacts were committed to
> it and the originating chat's working folder is not readable from this chat.
> Phase 9 therefore includes a self-contained reconstruction of the foundation it
> depends on (schema, auth, scheduling model, employee records, demo data) in the
> isolated `workforce/` app. It must not be merged into `src/` of the REA tool.

## Phase 9 — complete

Employee-facing application delivered:

- App shell: desktop sidebar, mobile header + five-tab bottom bar + navigation
  sheet, notification badge, profile menu, sign-out.
- Home dashboard, schedule (week/month/day/upcoming), shift history and detail.
- Profile with read-only employment data and editable contact details.
- Availability: recurring weekly editor and dated exceptions.
- Time off: submit, history, status labels, cancel pending requests.
- Shift swaps, attendance, notifications, error/loading/empty states.
- Tests: timezone/DST/calendar/lifecycle and a 24-check API smoke test.

## Phase 10 — complete

Availability and leave management:

**Employee**

- Weekly recurring availability editor with validation (seven rows, times inside
  the day, end after start).
- Dated availability changes: open a normally unavailable day, shorten a day, or
  mark a full day unavailable; each change has an optional note.
- Time-off requests with overlapped-request protection, status tracking and
  cancellation while pending.
- Request history timeline (submitted / approved / rejected / cancelled) and the
  manager's review note on every decided request.
- Employee pages link availability to the scheduler rules and state the employee
  display timezone.

**Manager (`/app/manage`, MANAGER/ADMIN only)**

- Overview: pending leave, availability conflicts, staffing shortages, rules in
  force.
- Time-off queue with approve/reject, an optional note to the employee, audit
  events, notification delivery and protection against double review or
  self-review.
- Availability board: weekly patterns, dated changes, approved leave, upcoming
  shifts, live conflict evaluation and per-shift re-check/override.
- Scheduling rules: enforcement mode (`STRICT`/`WARN`/`OFF`), override
  permission, required override note, time-off blocking and minimum daily staff.

**Scheduling integration**

- `src/lib/scheduling.ts` evaluates every shift against availability, dated
  exceptions and approved leave with wall-clock timezone maths (overnight and
  DST included).
- Policy decisions and overrides are persisted on `Shift`; a blocked attempt is
  still recorded for managers.
- Stale overrides are ignored after the employee's availability or leave changes.

**Tests** — 45 unit tests (19 scheduling, 19 time, 7 domain) and a 48-check API
smoke test covering approval, notes, notifications, tenant isolation, strict
blocking, note-required overrides, warn mode and rule changes.

## Phase 11 — complete

Shift swapping and replacement:

- Give-away, direct exchange and manager-assisted replacement.
- Open offers claimed by the first eligible colleague.
- Server-side validation at creation, acceptance and approval: availability,
  approved leave, overlap, rest period, weekly hour cap, position, department,
  location permission, shift status and schedule publication.
- Manager queue with location, department, employee, date and status filters,
  both employees' availability and schedules, and validation results.
- Approval reassigns shifts in one transaction with revision checks, audit
  history, employee notifications and rollback on any failure.
- Employee page: received requests, open offers, sent requests and full history.
- Tests: 59 unit tests and a 79-check API smoke test.

## Phase 12 — complete

Attendance management:

- Self-service clock-in for a published shift, break start/end with
  organization-configured paid and unpaid break types, and clock-out with
  server-calculated net working time.
- Attendance status model with on-time, late, early departure, missed clock-in,
  missing clock-out, absence, on break, pending correction and corrected.
- Configurable policy: early clock-in window, late grace, early-departure grace,
  missed/missing windows, absence window and optional workplace selection.
- Employee dashboard card and attendance page with live session, history,
  summary and correction requests.
- Manager live board with date, location, department, position, employee and
  status filters; per-record detail with breaks, metrics, exceptions and audit
  history.
- Correction workflow: employee request (clock-in, clock-out, break start, break
  end), manager approve/reject with note, original value preserved, append-only
  audit events and notifications.
- Attendance report (daily totals plus per-shift rows) with JSON and CSV output.
- Tests: 80 unit tests (21 attendance) and a 122-check API smoke test.

## Phase 13 — complete

Timesheet management:

- PostgreSQL switch with versioned Prisma migrations (`prisma/migrations/`).
  Local development runs a real PostgreSQL 19 server from the
  `embedded-postgres` dev dependency (`npm run db:up`).
- Pay periods (open/closed), versioned overtime policies (daily and weekly
  thresholds, multiplier, rounding with grace, break deduction rule, overnight
  business-date rule, gap threshold, effective dates).
- Calculation engine reads attendance, converts UTC punches to the employee
  timezone, assigns business dates by policy flag, rounds punches, deducts
  unpaid breaks, splits regular/overtime and records source attendance ids,
  policy snapshot and calculation version. Recalculation is idempotent.
- Manager queue with period/employee/status filters, per-entry detail with
  source punches and audit log, correction with required reason, approve/lock,
  reject with explanation, reopen, missing-punch and long-gap flags.
- Employee view by pay period with totals and a discrepancy flag that cannot
  edit hours.
- Fixed-column CSV export of approved rows.
- Tests: 100 unit tests (20 timesheet) and a 144-check API smoke test.

## Phase 14 — complete

Notifications and communication:

- Provider-independent `NotificationChannel` interface with the in-app channel
  only. No email, SMS or push integration.
- Notification table extended with payload, related entity, delivery status,
  attempts, error and next attempt; dedup keys, delivery log and per-type
  preferences added.
- Dedupe by database unique constraint with `ON CONFLICT DO NOTHING`, so
  retried actions, two code paths and concurrent worker runs produce one row.
- Retry backoff 1m / 5m / 15m / 1h / 4h, five attempts, then `FAILED` in the
  manager notification health view with an attempt log and manual retry.
- Wired triggers: swap requested/updated/decided, time-off submitted/decided,
  late clock-in manager alerts, missed clock-out alerts, upcoming-shift
  reminders and announcements.
- Database-backed worker `scripts/notify-worker.ts` (queue, reminders, missing
  clock-out), plus a manager run endpoint. Production needs a cron schedule.
- Notification centre with unread count, mark read/all, type and date filters,
  pagination and a preferences page. Critical types cannot be disabled.
- Manager announcements with server-side role, location or tenant-wide
  targeting, edit and expiry.
- Tests: 107 unit tests (7 notification) and a 163-check API smoke test.

Note: the earlier roadmap used "Phase 14" for the schedule builder. That work is
now Phase 16.

## Phase 15 — complete (independent audit)

Security, concurrency, isolation and performance audit of phases 9–14, plus the
two High scope findings from the first pass.

- New suites: API audit (95 checks), scheduling/employee concurrency audit (32),
  concurrency/journey audit (16), service/integration audit (16), performance at
  200 employees × 4000 shifts (24 checks and measurements, including 12-way
  concurrent latency), per-request query counts (9 endpoints).
- Fixed 5 High concurrency/data-integrity defects: time-off double decision,
  timesheet approve/reject/reopen/edit races, duplicate active breaks, duplicate
  open swap requests, two open attendance sessions per employee.
- Fixed a cross-tenant side effect: a manager-triggered notification run reached
  every tenant; it is now organisation-scoped.
- Built the employee-management API (list, detail, create, edit, CSV export) and
  the schedule-builder API (schedule create/list, shift create/read/edit, publish,
  cancel).
- Added a database exclusion constraint against double booking, revision-based
  edit protection against lost updates, conditional claims for publish/cancel,
  and fixed a login rate limit that counted successful sign-ins.
- Added three partial unique indexes, an advisory lock for recalculation,
  security headers, and a gitignore entry for `.env`.
- Regression: 107 unit tests, 163 smoke checks, production build — all pass.
- The remaining accepted risk (no row-level security) and the dependency
  advisories are argued in `PHASE15_AUDIT.md`.

## Next phases

### Phase 16 — Manager schedule builder screens (remaining Phase 7/8 work)
- Drag/drop assignment, labour cost and the publish button on top of the new API.
- Employee list screen and field editing on top of the new API.
- Availability and attendance-aware checks already run in the create/edit API;
  surface their conflicts in the builder UI.
- Shift assignment/publish/change/cancel notifications are now fired from the
  new action sites.

### Backlog after Phase 15
- Payroll system integration (rates, taxes and deductions stay out of scope).
- Kiosk terminal mode and badge input (no biometrics).
- Geofence verification, only with an explicit legal/privacy decision.
- Automatic period-close calculation and scheduled recalculation.

### Cross-cutting backlog
- Backups, monitoring and a production PostgreSQL connection plan.
- Email/push delivery for notifications through the same channel interface.
- Object storage for profile photos.
- i18n.
