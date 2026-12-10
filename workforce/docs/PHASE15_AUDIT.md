# Phase 15 — Independent audit report

Date: 2026-12-10. Scope: every subsystem delivered in phases 9–14 (the parts of
phases 1–8 that exist in this repository). Posture: independent reviewer. Tests
were re-derived from the phase requirements, not from the app's own suite.

Audit scripts live in `scripts/audit*.mjs` / `audit-service.ts`. Raw output is
stored in `audit-results/*.json`. Every number below comes from a run of those
scripts or of the existing checks, on this machine, against the production
build unless the row says otherwise.

## 1. Result summary

| Layer / suite | Command | Result |
| --- | --- | --- |
| Unit (existing phases 9–14) | `vitest run` | 107 passed / 107, 7 files |
| API audit | `node scripts/audit.mjs` | 81 passed, 3 failed of 84 |
| Concurrency + journey audit | `node scripts/audit-concurrency.mjs` | 16 passed / 16 |
| Service/integration audit | `tsx scripts/audit-service.ts` | 16 passed / 16 |
| Performance at volume | `node scripts/audit-perf.mjs` | 11 checks passed, 9 measurements, 0 failed |
| Query counts | `node scripts/audit-queries.mjs` | 9 endpoints measured, max 39 queries |
| API smoke (phases 9–14) | `node scripts/smoke.mjs` | 163 passed, 0 failed |
| Production build | `next build` | success |
| Migrations on a fresh database | `prisma migrate deploy` | 4 migrations applied, 35 tables |

The 3 API failures are scope gaps and one accepted design risk, not
regressions: no employee-management API, no schedule-builder API, and no
row-level security. They are listed in section 6.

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

### Employee management — 1 pass, 1 scope failure

There is no employee create/edit/list/export API in this build (phase 6 exists
only as seeded data). Cross-tenant employee CRUD and export therefore cannot be
tested, and the requirement is not implemented. The manager-page URL guard is in
place.

### Scheduling engine — 2 passes, 1 scope failure

There is no endpoint to create, edit, publish or cancel a shift, so publish
concurrency, double-booking prevention, lost updates and shift notifications
cannot be exercised. What does exist was tested: the employee schedule does not
emit `managerNotes`, and a shift availability re-check after the fact returns
409 `availability_conflict`. Timezone/DST maths is covered in the service audit.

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

### Database — 2 passes, 1 accepted risk

- 4 migrations apply cleanly to a new empty database: 35 tables, both new
  partial unique indexes present.
- Duplicate dedupe key is rejected by the database; a second attendance record
  for one shift is rejected.
- RLS: 0 of 35 tables have row-level security. Tenant scoping is application
  level only. Accepted risk, see section 6.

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
- Dependencies: `npm audit` — 9 advisories: 2 critical, 5 high, 2 moderate, all
  in development tooling (vitest/tinypool, prisma CLI, postcss, effect,
  deepmerge-ts). No production runtime package is affected. Deferred, see
  section 6.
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

### Remaining risks

| Severity | Finding | Reasoning for deferral |
| --- | --- | --- |
| High (scope) | No employee-management API (create/edit/list/export). Phase 6 is seeded data only. | This is a missing feature, not a defect in delivered code. Building it is phase 16 work. Cross-tenant employee CRUD therefore remains untested. |
| High (scope) | No schedule builder: no create/publish/edit/cancel shift endpoint. Publish concurrency, double-booking and the four shift notification types cannot be exercised. | Same: the roadmap schedules this as phase 16. The read/swap/replacement paths that do exist passed. |
| Medium | No row-level security: 0 of 35 tables. A direct database connection sees all tenants. | Single application role, no tenant-supplied DB credentials, all access through org-scoped Prisma queries (28/28 isolation checks passed). Adding RLS needs a connection-per-tenant design and is larger than this phase. |
| Medium | `npm audit`: 2 critical, 5 high, 2 moderate. | All in dev tooling (vitest/tinypool, prisma CLI/config, postcss via next, effect, deepmerge-ts). No production runtime exposure. Upgrading the test runner and Prisma CLI risks destabilising a passing suite; recommended as a separate maintenance change with a lockfile refresh and full re-run. `next` has a moderate postcss advisory; no untrusted CSS is processed. |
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
- New audit suites: 81/84 API, 16/16 concurrency, 16/16 service, 11/11
  performance checks.

## 5a. What was not measured

- Response-time degradation under concurrent writes. Concurrency runs verified
  correctness (status codes, row counts, audit rows) but timed API latency was
  measured only for single sequential requests.
- A full Lighthouse report. The sandbox has no Lighthouse binary; navigation
  timing, First Contentful Paint and transfer size were recorded instead.
- Employee-page layout after the preview proxy session cookie was cleared. Only
  the manager pages were measured at the three breakpoints.

## 6. Phase 16 dependencies

1. Employee-management API (create/edit/list/export) — blocks the employee
   isolation requirements from being tested.
2. Schedule builder (create/publish/edit/cancel shifts, drag/drop, labour cost)
   — blocks publish concurrency, double-booking and the four shift notification
   triggers.
3. Dependency refresh (vitest, Prisma CLI, postcss/Next) as a separate change
   with a full re-run.
4. Production operations: shared rate-limit store, managed PostgreSQL with
   backups, cron for `npm run notify:run`, HTTPS so the session cookie is
   `Secure`.
