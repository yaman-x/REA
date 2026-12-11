# Phase 15 — Independent audit report

Date: 2026-12-10. Scope: every subsystem delivered in phases 9–14 (the parts of
phases 1–8 that exist in this repository). Posture: independent reviewer. Tests
were re-derived from the phase requirements, not from the app's own suite.

Audit scripts live in `scripts/audit*.mjs` / `audit-service.ts`. Raw output is
stored in `audit-results/*.json`. Every number below comes from a run of those
scripts or of the existing checks, on this machine, against the production
build unless the row says otherwise.

## 0. Follow-up: the two High findings are closed

The first audit pass reported three failed checks: no employee-management API,
no schedule-builder API and no row-level security. The first two were scope
failures, not defects, and they are now built and tested. The numbers below come
from the follow-up run on this machine.

| Layer / suite | Command | Result |
| --- | --- | --- |
| API audit | `node scripts/audit.mjs` | 94 passed, 1 failed of 95 (only the RLS check, accepted Medium) |
| Scheduling + employee concurrency | `node scripts/audit-scheduling.mjs` | 32 passed / 32 |
| Unit | `vitest run` | 107 passed / 107 |
| Concurrency + journey | `node scripts/audit-concurrency.mjs` | 16 passed / 16 |
| Service/integration | `tsx scripts/audit-service.ts` | 16 passed / 16 |
| Performance at volume | `node scripts/audit-perf.mjs` | 13 checks passed, 11 measurements, 0 failed |
| API smoke | `node scripts/smoke.mjs` | 163 passed, 0 failed |
| Production build | `next build` | success |
| Migrations on a fresh database | `prisma migrate deploy` | 5 migrations, 35 tables, both new constraints present |
| Employee pages at three widths | Cloud browser, `audit-results/responsive.json` | 12 of 12 pages had no horizontal overflow |

What was built and verified:

- **Employee management API** — list, detail, create, edit and CSV export under
  `/api/manage/employees`. Cross-tenant read, edit, create and export all fail;
  duplicate employee codes return 409; the CSV row count equals the
  organization's employee count.
- **Schedule builder API** — `/api/manage/schedules` (create/list),
  `/api/manage/schedules/:id/publish`, `/api/manage/shifts` (list/create),
  `/api/manage/shifts/:id` (read/edit) and `/api/manage/shifts/:id/cancel`.
- **Double booking** — a partial PostgreSQL exclusion constraint
  (`shift_employee_no_overlap`) on `(employeeId, tsrange(startAt, endAt))` for
  scheduled shifts, plus a `shift_ends_after_start` check. Two simultaneous
  writes of one shift produce one 201 and one 409; a raw insert that bypasses
  the API is rejected by the database.
- **Lost update** — editing a shift accepts `expectedRevision`; of two edits
  sent from the same revision, one is 200 and one is 409, and the saved row
  matches the winner.
- **Publish and cancel races** — the draft row and the shift row are claimed
  with conditional updates, so three simultaneous publishes publish once and
  create one notification per shift; two simultaneous cancels cancel once and
  notify once. An open swap request is closed when its shift is cancelled.
- **Login rate limit** — the limiter counted successful sign-ins as well as
  failed ones, so eight normal sign-ins from one IP and email in 15 minutes
  locked the user out. It now counts failures only; the brute-force test
  (nine wrong passwords, then 429) still passes.

Row-level security is the one remaining failed check. It is a deliberate
accepted risk with an explicit argument in section 7; it is not relabelled as
out of scope.

## 1. Result summary (first pass)

| Layer / suite | Command | Result |
| --- | --- | --- |
| Unit (existing phases 9–14) | `vitest run` | 107 passed / 107, 7 files |
| API audit (first pass) | `node scripts/audit.mjs` | 81 passed, 3 failed of 84 |
| Concurrency + journey audit | `node scripts/audit-concurrency.mjs` | 16 passed / 16 |
| Service/integration audit | `tsx scripts/audit-service.ts` | 16 passed / 16 |
| Performance at volume (first pass) | `node scripts/audit-perf.mjs` | 11 checks passed, 9 measurements, 0 failed |
| Query counts | `node scripts/audit-queries.mjs` | 9 endpoints measured, max 39 queries |
| API smoke (phases 9–14) | `node scripts/smoke.mjs` | 163 passed, 0 failed |
| Production build | `next build` | success |
| Migrations on a fresh database (first pass) | `prisma migrate deploy` | 4 migrations applied, 35 tables |

The 3 API failures were scope gaps and one accepted design risk, not
regressions: no employee-management API, no schedule-builder API, and no
row-level security. The first two are now closed (section 0).

## 2. Tests executed, by module and layer

### Authentication and authorization — 10 checks, 10 passed

- Anonymous request to a protected API returns 401; a tampered cookie returns 401.
- A session row whose `expiresAt` has passed returns 401 and the row is deleted.
- Logout deletes the server-side session; the old cookie is rejected afterwards.
- The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`. The token is stored as a
  SHA-256 hash (64 hex characters), never in plaintext.
- Wrong password and unknown email both return 401 with the same message.
- Ten failed sign-ins for one email+IP return 429 after the configured limit.
- A new random token is issued on every sign-in (no session fixation).
- No JWT is used, so token-payload leakage does not apply.
- Password reset does not exist in this build; there is no reset token to test.

### Role-based authorization matrix — 34 endpoints, 34 denied correctly

Every manager endpoint (`/api/manage/...`, 34 route+method pairs) was called
without a session and as an employee. All returned 401 and 403 respectively.
All 14 employee endpoints also returned 401 without a session. An employee
cannot load `/app/manage` by URL (server redirect, 307).

### Multi-tenant isolation — 28 checks, 28 passed

A second organisation ("Audit Tenant B") with its own manager, employees,
published schedule, shift, time-off request, swap, notification, timesheet,
attendance record, correction and announcement was created in the same
database.

By ID manipulation, the other tenant's manager and employee attempted to:

- read/offer another tenant's shift for a swap (404)
- cancel another tenant's time-off request (404)
- mark another tenant's notification read (404)
- flag another tenant's timesheet (404)
- delete another tenant's availability exception (404)
- submit a correction on another tenant's attendance record (404)
- read, review, reassign another tenant's swap (404)
- review another tenant's time off (404)
- read, edit, approve, reject, reopen another tenant's timesheet (404)
- recalculate or export another tenant's pay period (404)
- read another tenant's attendance record, review its correction (404)
- edit or expire another tenant's announcement (404)
- retry another tenant's failed notification (404)
- clock in to another tenant's shift (404) and use its break type (404)

Query-parameter scoping: passing a foreign `employeeId`, `locationId` or
`payPeriodId` to the manager attendance, swap and timesheet lists returned 200
with no foreign rows or names. The timesheet employee filter list is
tenant-scoped.

### Employee management — 7 checks, all passed

List, detail, create, edit and CSV export now exist. A second tenant cannot
read, edit or create an employee in the first tenant, and its list and export
exclude those rows. The CSV row count matches the organization count. An
employee role gets 403 on every employee endpoint. The manager-page URL guard
is in place.

### Scheduling engine — 7 API checks plus 32 scheduling checks, all passed

The builder now exists, so the requirements can be exercised directly: create,
edit, publish and cancel a shift; availability enforcement with an override;
double-booking rejection in sequence and under a race; publish and cancel
races; and cross-tenant access by id. See section 0 and `audit-results/scheduling.json`.
The employee schedule still never emits `managerNotes`, and a shift availability
re-check after the fact returns 409 `availability_conflict`. Timezone/DST maths
is covered in the service audit.

### Manager and employee dashboards

- API responses are built from explicit `select` maps; `managerNotes` is never
  selected for employee queries and did not appear in rendered HTML.
- Manager-only pages redirect employees at the server layer.
- Dashboard data is scoped by `session.employee.organizationId` and, for
  employees, by their own `employeeId` (verified through the isolation suite).

### Availability — 3 checks, 3 passed

Inverted windows are rejected, duplicate weekdays in one submission are
rejected, past-dated exceptions are rejected. A change made after a shift was
scheduled is detected by the shift re-check.

### Shift swapping — 4 API checks + 4 concurrency checks, all passed

- Only one of two simultaneous claims on an open offer succeeds.
- Two managers approving the same swap: one 200, one 409, one history row.
- Two simultaneous requests for one shift: one 201, one 409, one open row.
- A shift cancelled after the request was made: accepting it returns 409 and the
  request is not left approved.
- Full journey (offer → claim → manager approval → schedule change →
  notification) passed, and the resource stayed invisible to the other tenant.

### Attendance — 5 API checks + 3 concurrency/service checks, all passed

- Clock-out without an open session: 409, no crash.
- Break start without a session: 409. Two simultaneous break starts: one active
  break.
- Two simultaneous clock-ins for one shift: one record.
- Clock-in validation covers published status, window, approved time off and
  cross-tenant IDs.
- Overnight/DST instants are correct (see service audit).

### Timesheets — 3 API checks + 4 concurrency checks, all passed

- An approved entry rejects a direct API edit (409).
- Two simultaneous approvals: one 200, one 409, one APPROVED audit row.
- Approve and reject at the same time: one wins, the other gets 409; the final
  state matches the winner.
- Two simultaneous recalculations: both 200, no duplicate employee-day, no
  doubled minutes (advisory lock added).
- Export refuses a foreign pay period; an employee cannot export.

### Notifications — 8 API checks + 4 service checks, all passed

- 20 concurrent identical `createNotification` calls produce 1 row and 1 dedupe
  key; a new event version produces a second row.
- Reminder run twice: 4 created on the first run, 0 on the second.
- A manager-triggered run does not touch another tenant's shifts.
- Failed delivery is visible to managers, retry delivers it; failed rows are
  hidden from the employee list; critical types reject disabling; optional types
  honour it.
- Retry policy: 1 m, 5 m, 15 m, 1 h, 4 h, then FAILED with no next attempt.

### Database — 3 passes, 1 accepted risk

- 5 migrations apply cleanly to a new empty database: 35 tables, the earlier
  partial unique indexes and the new exclusion/check constraints present.
- Duplicate dedupe key is rejected by the database; a second attendance record
  for one shift is rejected.
- RLS: 0 of 35 tables have row-level security. Tenant scoping is application
  level only. Accepted risk, with the argument in section 7.

### Security checks — 18 checks, all passed except the noted risks

- SQL injection: payloads `'; DROP TABLE "User"; --`, `' OR 1=1 --`,
  `\'; SELECT * FROM "Session"; --`, a stacked `DELETE`, and a URL-encoded
  variant were submitted through time-off notes, announcement title/body and
  five filter query parameters. All were stored verbatim as data, all tables
  remained, and no request returned 5xx. Every Prisma query is parameterized;
  the only raw SQL is our tagged-template advisory lock.
- XSS: `<img src=x onerror="alert(1)">` in an announcement title/body, a swap
  note, a time-off note and a manager decision note. All server-rendered pages
  escaped it (`&lt;img`), the raw tag never appeared, and the source has no
  `dangerouslySetInnerHTML`.
- CSRF/CORS: no `Access-Control-Allow-Origin` for a foreign origin, a
  form-encoded POST is rejected (400, JSON only), cookies are `SameSite=Lax`.
  There is no CSRF token and the server does not check `Origin`; the Lax cookie
  is the control. Recorded as a residual risk.
- Secrets: no hardcoded credential, key or connection string in `src/`,
  `prisma/`, `scripts/` or `docs/` beyond the documented demo password.
  `workforce/.env` is now gitignored; nothing under `workforce/` is committed.
- Dependencies: `npm audit --omit=dev` — 4 high, 0 critical. The full audit adds
  2 critical and 1 moderate in the test runner. `postcss` was fixed with an
  override. Package-by-package detail is in section 7.1.
- Headers: added `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy`; `X-Powered-By` removed.

### Performance — production build, 200 employees, 4000 shifts, 2800 timesheet rows

Thresholds set before measuring: API p95 < 1000 ms, page < 2500 ms, no endpoint
over 60 queries, no per-row query growth.

| Endpoint / page | p50 | p95 |
| --- | --- | --- |
| `GET /api/manage/attendance?date=` | 117.8 ms | 262.0 ms |
| `GET /api/manage/swaps` | 24.0 ms | 46.4 ms |
| `GET /api/manage/timesheets` (2800 rows) | 225.4 ms | 400.4 ms |
| `GET /api/notifications` | 9.1 ms | 13.8 ms |
| `GET /api/timesheets` | 8.8 ms | 15.9 ms |
| `/app/manage` page | 700.7 ms | 1082.7 ms |
| `/app/manage/attendance` page | 49.2 ms | 122.1 ms |
| `/app/schedule?view=month` | 24.6 ms | 81.0 ms |
| `/app` employee dashboard | 39.0 ms | 66.3 ms |

Query counts per request (Prisma query log, dev server, same volume):
attendance board 29, swap queue 11, timesheet queue 11, notifications 11,
employee timesheets 11, manager dashboard 26, attendance page 30, schedule 13,
employee dashboard 39. Counts do not grow with row count — no N+1 on these
paths.

Query counts for the employee, schedule and shift endpoints added in the Phase
15 follow-up, measured the same way at 200 employees and 4,000 shifts
(`node scripts/audit-queries.mjs`; raw data `audit-results/queries.json`, SQL
`audit-results/queries-detail.txt`):

| Request | Queries |
| --- | --- |
| `GET /api/manage/employees` (10 rows) | 15 |
| `GET /api/manage/employees` (100 rows) | 15 |
| `GET /api/manage/employees/[id]` | 14 |
| `GET /api/manage/employees/export` (200 rows CSV) | 11 |
| `POST /api/manage/employees` | 10 |
| `PATCH /api/manage/employees/[id]` | 11 |
| `GET /api/manage/schedules` | 8 |
| `POST /api/manage/schedules` | 12 |
| `GET /api/manage/shifts` (2 shifts) | 12 |
| `GET /api/manage/shifts` (1,000 shifts) | 12 |
| `GET /api/manage/shifts/[id]` | 11 |
| `POST /api/manage/shifts` | 27 |
| `PATCH /api/manage/shifts/[id]` | 28 |
| `POST /api/manage/schedules/[id]/publish` (4,000 shifts) | 18 |
| `POST /api/manage/shifts/[id]/cancel` | 17 |

Every request resolves the session through a nested include, which costs about
seven to nine of these queries. List counts do not change with the number of
rows (10 vs 100 employees: 15; 2 vs 1,000 shifts: 12). Write counts are fixed.

One N+1 was found and fixed before the final measurement: schedule publish
called `createNotification` once per shift (four queries each, about 16,000
queries for a 4,000-shift week). It now uses `createNotificationsBulk`, which
resolves recipients, claims dedup keys, reads back the winners and inserts the
messages in five statements. The dedup unique index still allows exactly one
winner per message under concurrent publishes. Re-measured: 18 queries for
4,000 shifts and 4,000 notifications. The cancel path also cancels open swap
requests in two statements instead of two per request.

Pagination: 30 notifications return page 1 = 15, page 2 = 15, page 3 = 0,
`total` 30, `pageCount` 2, no overlapping ids.

Frontend: production build ships 103 kB shared First Load JS; the heaviest page
is 110 kB. Browser loading metrics were measured through the preview proxy in
development (2 MB dev bundle, TTFB 0.6–1.4 s, FCP 1.4–1.7 s). A Lighthouse run
was not executed (no Lighthouse binary in the sandbox); this is the equivalent
measurement and is labelled as such.

Responsive: at 1440, 768 and 390 px the manager pages had no document-level
horizontal overflow (`scrollWidth <= innerWidth`); the only elements past the
viewport were `a.tab` inside the intentionally scrollable tab strip. Employee
pages were not visually re-checked after the preview session cookie was cleared;
this is not verified.

## 3. Findings

### Fixed in this phase

| # | Severity | Location | Finding | Fix |
| --- | --- | --- | --- | --- |
| 1 | High | `POST /api/manage/time-off/[id]/review` | Simultaneous approve and reject both returned 200, wrote two decision events and left the row APPROVED. Notifications for both outcomes were created. | Conditional `updateMany` on `status = PENDING` inside the transaction; loser gets 409. Verified: 200/409, 1 event. |
| 2 | High | `approveTimesheet`, `rejectTimesheet`, `reopenTimesheet`, `updateTimesheet` | Status was read before the transaction and the row updated unconditionally. Two approvals produced two APPROVED audit rows; approve could overwrite a concurrent reject. | Status-guarded `updateMany` claim; notifications now written in the same transaction. Verified: 200/409, 1 audit row, final state matches winner. |
| 3 | High | `POST /api/attendance/breaks/start` | Two simultaneous break starts both returned 201 and created two active breaks. | Partial unique index `AttendanceBreak_one_active_per_session` + 409 on P2002. Verified: 201/409, 1 open break. |
| 4 | High | `POST /api/swaps` | Two simultaneous requests for one shift both returned 201 and left two open requests. | Partial unique indexes on `shiftId` and `exchangeShiftId` (PENDING/ACCEPTED) + P2002 → 409 in the employee and manager-replacement paths. Verified: 201/409, 1 open row. |
| 5 | High | `POST /api/attendance/clock-in` | Two different shifts could both be clocked in for one employee under a race (only the per-shift unique protected). | Partial unique index `AttendanceRecord_one_open_per_employee`; P2002 maps to 409. |
| 6 | Medium | `POST /api/manage/notifications/run` | The manager-triggered run processed the whole database: reminders and missing-clock-out alerts for every tenant, and its counts leaked other tenants' activity. | `processNotificationQueue`, `runUpcomingShiftReminders`, `runMissingClockOutAlerts` accept an optional organisation; the API passes the session's. The worker still runs globally. Verified: cross-tenant reminder count 0 → 0. |
| 7 | Medium | `recalculateTimesheets` | Concurrent recalculation relied on the unique key to fail one request (500) rather than serialising. | `pg_advisory_xact_lock` per pay period. Verified: both 200, no duplicate employee-day. |
| 8 | Medium | `timesheet-service` notifications | Approve/reject/flag wrote the notification after the transaction, outside it. | Moved inside the same transaction. |
| 9 | Low | `POST /api/time-off/[id]/cancel` | Two simultaneous cancels could both write a CANCELLED event. | Conditional claim; loser 409. |
| 10 | Low | `next.config.mjs`, `.gitignore` | No security headers; `workforce/.env` was not ignored (only `.env.local`). | Four headers added, `X-Powered-By` removed, `.env` ignored. |
| 11 | Critical | `Shift` table | Nothing in the database stopped two overlapping scheduled shifts for one employee; only the API checked. | Partial exclusion constraint `shift_employee_no_overlap` on `(employeeId, tsrange(startAt, endAt))` and a `shift_ends_after_start` check. Verified with an API race (201/409) and a raw insert that the database rejected. |
| 12 | High | `PATCH /api/manage/shifts/:id` | Two managers editing one shift from the same read could overwrite each other. | `expectedRevision` accepted and applied as a conditional update; the loser gets 409. Verified 200/409 with the saved note matching the winner. |
| 13 | High | publish and cancel endpoints | A double publish could send duplicate schedule notifications; a double cancel could send duplicate cancellation notices and leave swap requests open. | Conditional claim on the draft row and on the shift row; notifications are written inside the same transaction. Verified: three publishes -> one publish and one notification per shift; two cancels -> one cancel and one notification; the open swap request becomes CANCELLED. |
| 14 | Medium | `POST /api/auth/login` | The rate limiter counted successful sign-ins, so eight normal sign-ins from one IP and email in 15 minutes locked the user out. | It now counts failed sign-ins and clears the counter on success. The nine-wrong-password test still ends in 429. |

### Remaining risks

| Severity | Finding | Reasoning for deferral |
| --- | --- | --- |
| Medium | No row-level security: 0 of 35 tables. A direct database connection sees all tenants. | Accepted deliberately, with the full argument in section 7. The measured effect stays visible as the one failing audit check. |
| Medium | `npm audit --omit=dev`: 4 high (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`). Full audit adds 2 critical (`vitest`, `tinypool`) and 1 moderate (`@vitest/mocker`). | `postcss` was fixed with an override to 8.5.34, so the `next` advisory is gone. The 4 remaining production-tree packages come from `@prisma/client` → `prisma` → `@prisma/config`; the advisories are in config parsing and CLI code, not in the query path. The fix is Prisma 7, a breaking major. The critical advisories are in the test runner only. Deferred as a separate maintenance change with a full re-run; see the package table in section 7.1. |
| Medium | No CSRF token; state-changing endpoints rely on `SameSite=Lax`, JSON-only bodies and no CORS. Origin is not checked. | Lax blocks browser cross-site POSTs; the JSON content-type check blocks form-based CSRF; no CORS headers are emitted. A token adds little for a same-origin app. |
| Medium | Login rate limit is an in-process `Map` keyed by IP+email. | Per-instance only; a multi-instance deployment multiplies the limit, and a proxy that forwards `x-forwarded-for` can be spoofed if not trusted. Needs a shared store in production. |
| Medium | `/app/manage` is the slowest screen: 700 ms p50 / 1083 ms p95 at 200 employees. | Under the 2500 ms threshold, 26 queries and no N+1. Cost is conflict evaluation over 14 days of shifts. Optimise if the customer volume grows. |
| Low | Notification delivery is a read-then-write; two overlapping workers can write two delivery-log rows for one notification. | Cosmetic in the health view; the row still becomes DELIVERED once. No data loss. |
| Low | No CSP header. | Basic headers were added; a CSP needs a nonce/hash setup for Next's inline bootstrap scripts and is a separate hardening task. |
| Low | Session is a fixed 12 h lifetime, no rotation or idle timeout; cookie `Secure` only in production. | Acceptable for the demo; production must run HTTPS (then `Secure` is set). |
| Low | Password-reset tokens (single-use/expiry) in the brief do not exist in this build. | Feature absent; nothing to test. |

## 4. Before/after

| Behaviour | Before | After |
| --- | --- | --- |
| Approve + reject one time-off request at once | Both 200, two events, row APPROVED, two notifications | 200 + 409, one event, one outcome |
| Approve one timesheet twice at once | Both 200, two APPROVED audit rows | One 200, one 409, one audit row |
| Approve and reject one timesheet at once | Race could leave the wrong final state | One 200, one 409, final state consistent |
| Two break starts at once | Two active breaks | One active break, 409 for the loser |
| Two swap requests for one shift | Two open requests | One open request, 409 for the loser |
| Two open attendance sessions (different shifts) | Possible under a race | Blocked by the database |
| Manager "run notifications" | Processed every tenant | Only the manager's organisation |
| Two recalculations at once | Possible unique-key 500 | Both succeed, serialised per pay period |
| Security headers | None, `X-Powered-By: Next.js` | `nosniff`, `DENY`, `same-origin`, permissions policy |
| `.env` | Not ignored by `workforce/.gitignore` | Ignored |

## 5. Regression after the fixes

- Unit: 107/107 passed (unchanged).
- Smoke: 163/163 passed against the production build; one fixture now closes an
  earlier open attendance session before creating the missing-clock-out record,
  because the database now enforces one open session per employee. No assertion
  was removed or relaxed.
- Build: success.
- Audit suites after the follow-up: 94/95 API (the one failure is the accepted
  RLS risk), 32/32 scheduling/employee, 16/16 concurrency, 16/16 service, 13/13
  performance checks and 11 measurements.
- Smoke fixtures now respect the database invariants that phase 15 added: the
  finished attendance fixture shift is cancelled before an overlapping fixture
  is created, the early-window probe sits after the seeded evening shift, a
  prior open session is closed before the missing-punch fixture, and the
  ineligible-colleague probe picks a shift with no open swap request. No
  assertion was removed or relaxed.

## 5a. Measurements completed in the follow-up

**Concurrent latency** (production build, same 200-employee / 4000-shift fixture):

| Test | Result |
| --- | --- |
| Attendance board, 12 concurrent readers × 5 rounds (60 requests) | p50 289.4 ms, p95 348.3 ms, 0 failures |
| 8 concurrent shift creates for 8 different employees | 371.1 ms wall time, 8 of 8 created, 0 conflicts |
| Sequential attendance board p95 for comparison | 262.0 ms |

The 12-way p95 is 86 ms above the sequential p95. No request returned 5xx.

**Employee responsive layout** (Chromium through the preview hostname, signed in
as Maya): `/app`, `/app/schedule`, `/app/timesheets` and `/app/notifications` at
1440, 768 and 390 px. All 12 combinations had `scrollWidth <= innerWidth` and no
element crossing the viewport edge. Raw data: `audit-results/responsive.json`.

**Still not measured:** a Lighthouse report (no Lighthouse binary in the
sandbox); navigation timing and First Contentful Paint were recorded instead.

## 6. Phase 16 dependencies

1. Drag-and-drop and labour-cost views for the schedule builder. The data API
   and the rules it enforces now exist.
2. A manager screen for the employee-management API. The API and its tenant
   isolation are tested; there is no UI for it yet.
3. Dependency refresh (vitest, Prisma major) as a separate change with a full
   re-run.
4. Production operations: shared rate-limit store, managed PostgreSQL with
   backups, cron for `npm run notify:run`, HTTPS so the session cookie is
   `Secure`.

## 7. Row-level security: the case for keeping it application-level

The audit check still fails: 0 of 35 tables have row-level security. This is a
decision, not an omission. Here is the argument, and the conditions that would
reverse it.

**What RLS would add.** Every tenant read and write currently carries
`organizationId` from the session. RLS would catch the one bug that pattern
cannot: a query that forgets the tenant predicate and still compiles. The
isolation suites (46 cross-tenant probes across both passes) prove the present
code does not have that bug; they cannot prove future code will not.

**Why it is not a safe change for this architecture today.**

1. RLS needs the tenant identity inside the database session. Prisma pools
   connections, and this app does not wrap a request in a transaction. A
   per-request `SET LOCAL app.organization_id` only works if every query in the
   request runs on that transaction, so it needs a data-layer refactor of 34 API
   routes, 20 server-rendered pages and the shared query module.
2. A partial rollout is worse than none. If some paths set the variable and the
   policy treats an empty value as "allow", the check passes while protection is
   zero. If it treats empty as "deny", those paths break. Either way the green
   check would be false assurance, which is exactly what this audit must not
   produce.
3. The application connects as the table owner. PostgreSQL bypasses RLS for the
   owner unless `FORCE ROW LEVEL SECURITY` is set, which also applies to
   migrations, the seed and the notification worker.
4. `scripts/notify-worker.ts` is intentionally global. It would need a second,
   `BYPASSRLS` role and a maintained exemption path.

**Why the residual risk is Medium and acceptable now.** The database is reachable
only from the server process; clients never hold credentials. All SQL is
Prisma-generated and parameterised. Every API route resolves the organization
from the session, and every tenant resource is looked up by `{ id, organizationId }`.
The deployment is a single application role against a managed database, with no
customer-supplied SQL, no per-tenant database users and no read replica.

**Conditions that would reverse this decision.** Implement RLS with `FORCE`,
a per-request transaction that sets the GUC, a dedicated non-owner application
role and a separate worker role, then test that a request without the GUC
returns zero rows, if any of these becomes true:

- a database connection, replica or BI export is given to a customer;
- tenants get their own database credentials or schemas;
- an admin or impersonation feature passes raw IDs across tenants;
- another service writes to the same tables.

### 7.1 Dependency findings behind the critical and high ratings

`npm audit --omit=dev` (production tree): **4 high, 0 critical, 0 moderate**.

| Package | Severity | Path | Reachable from a request? |
| --- | --- | --- | --- |
| `deepmerge-ts` | high | `@prisma/client` → `prisma` → `@prisma/config` | No: Prisma config loading |
| `effect` | high | same | No: schema template-literal compilation in the CLI |
| `@prisma/config` | high | same | No: CLI/config only |
| `prisma` | high | direct dev dependency, also pulled by `@prisma/client` | No: CLI |

Full audit (`npm audit`, includes dev): adds **2 critical** — `vitest` and
`tinypool` (prototype-pollution gadget to RCE, test runner only) — and **1
moderate** — `@vitest/mocker` (path traversal in the test runner). The earlier
`postcss` high and `next` moderate are gone: `next` now resolves
`postcss@8.5.34` through a package override, and the production build passes.

Fix path: Prisma 7 and Vitest 4/5 are breaking majors. They change the client
generator, the test runner and the Prisma config format, so they belong in one
maintenance change with a lockfile refresh and a full re-run of every suite in
this report. No production package is affected by the critical findings.
