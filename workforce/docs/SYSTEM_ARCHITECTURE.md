# System Architecture — REA Workforce

## 1. Product scope

REA Workforce is a workforce management and employee scheduling platform. This
repository contains the **employee application** and the backend it depends on:

| Layer | Responsibility |
| --- | --- |
| Employee web app | Schedule, shifts, availability, time off, swaps, attendance, notifications, profile |
| Manager tooling | Availability board, time-off approval with notes, swap review and replacement, live attendance, correction decisions, attendance reports, staffing shortages, scheduling and attendance rules |
| HTTP API | Session authentication, employee-scoped reads, swap rules and mutations, manager-only approvals |
| Domain layer | Status vocabulary, shift lifecycle, timezone and duration rules, availability evaluation |
| Persistence | PostgreSQL via Prisma (organizations, locations, employees, schedules, shifts, requests, policies, attendance, timesheets) |

The manager schedule builder remains a future phase.
Phase 11 adds shift swaps: give-away, direct exchange and manager-assisted
replacement. Approval revalidates every scheduling rule and reassigns the shift
(or both shifts) in one transaction with audit history. It does not create or
publish new shifts yet.

Phase 12 adds self-service attendance. Employees clock in for their own
published shift, start and end configured break types, clock out, review
server-calculated time and submit correction requests. Managers get a live
attendance board, exception detection, correction decisions with an audit trail,
range reports and a CSV export. Attendance rules (early window, grace, missed
and missing thresholds, absence window, optional workplace verification) are
stored per organization. GPS is not collected, pay is not calculated and no
attendance data is sent to an external service.

Phase 13 adds pay-period timesheets. A manager creates a pay period and
overtime policy, then recalculates entries from attendance. Each entry records
its source attendance ids, regular/overtime minutes, deducted breaks, the policy
snapshot and a calculation version. Employees see their own timesheets and can
flag a discrepancy. Managers correct with a required reason, approve (which
locks the row), reject with an explanation, reopen with an audit trail, close
a pay period and export approved rows as CSV. The engine is pure, unit-tested
against DST, midnight, rounding boundaries, multi-break shifts and mid-period
policy changes, and recalculation is idempotent. This is an hours tool, not a
payroll or legal compliance product.

## 2. Runtime

- **Next.js 15 (App Router)**, React 19, TypeScript strict mode.
- **Server Components** render every employee screen. They read through
  `src/lib/queries.ts`, which is session-scoped and always filters by the
  authenticated employee.
- **Route Handlers** (`src/app/api/**`) own every mutation. They validate
  payloads, derive identity from the session cookie, and return a single JSON
  envelope.
- **Client Components** are used only where interaction requires them: forms,
  dialogs, the live countdown, navigation active states, and the mobile menu.
- **Prisma 6 + PostgreSQL** for persistence. The schema is in
  `prisma/schema.prisma`; migrations are in `prisma/migrations/`. Local
development starts PostgreSQL with `npm run db:up` (embedded binaries).

```
Browser ──HTML/RSC──> Next.js server ──Prisma──> PostgreSQL
   │                        │
   └──fetch JSON───────────>Route handlers (session cookie auth)
```

## 3. Authentication and session management

- Credentials are verified with `scrypt` (64-byte derived key, per-user salt).
- A successful login creates a `Session` row whose `tokenHash` is a SHA-256 of a
  32-byte random token. Only the hash is stored.
- The raw token lives in an `HttpOnly`, `SameSite=Lax` cookie (`wf_session`),
  `Secure` in production, valid for 12 hours. Deleting the row invalidates it.
- Sign-in is rate limited per `IP + email` (8 attempts / 15 minutes).
- `requireEmployee()` guards every `/app` route; unauthenticated visitors are
  redirected to `/login?next=…`.
- `requireApiEmployee()` returns 401 for anonymous API calls.
- `requireManager()` guards `/app/manage/**` and redirects employees to `/app`;
  `requireApiManager()` returns 403 on manager APIs. Both read `User.role` from
  the database session, never from a header or body.

## 4. Authorization model

Authorization is **server-derived** and never trusts browser-supplied IDs:

1. `getSession()` resolves user → employee, verifies the employee belongs to the
   same organization as the user, and rejects terminated employees.
2. Every query is scoped by `employeeId` **and** `organizationId`.
3. Shift visibility requires `shift.publishedAt != null` and
   `schedule.status = PUBLISHED`.
4. Location-scoped reads (announcements, swap opportunities) are restricted to
   the employee's authorized locations.
5. Route handlers for requests look the record up with
   `where: { id, employeeId, organizationId }`, so a foreign ID yields 404.
6. Only contact details and display timezone are employer-editable; employment
   fields are absent from the profile update handler.
7. Manager queries add `organizationId` to every filter and scope records by the
   manager's own organization; a second tenant's request is a 404, not a 403.

See `PERMISSION_MATRIX.md` for the full table.

## 5. Time model (summary)

All shift times are absolute UTC instants (`startAt`, `endAt`) plus the
location's IANA timezone and a `businessDate` (`YYYY-MM-DD`) derived in that
timezone. Formatting always passes an explicit `timeZone` to `Intl`; nothing
relies on the server's or browser's local zone. See `SCHEDULING_ENGINE.md`.

## 6. Navigation and layout

- Desktop (≥960px): sticky header + 252px sidebar with grouped destinations
  (My work / Requests / Account) and an employee card with sign-out.
- Mobile: sticky compact header (menu sheet, brand, notifications, avatar) and a
  fixed five-tab bottom bar — Home, Schedule, Requests, Alerts, Profile. The
  menu sheet exposes every destination.
- All navigation renders only implemented, authorized destinations.

## 7. Error handling, loading and empty states

- Route-level `loading.tsx` renders skeletons; the shift detail route deliberately
  has no streaming boundary so `notFound()` can return a real 404.
- `error.tsx` provides a retry affordance for render failures.
- API failures return `{ ok:false, error:{ message, code, fieldErrors } }` and
  the client maps them into inline alerts.
- Every list has a designed empty state; every form has inline validation and a
  confirmation for destructive actions.

## 8. Performance decisions

- Dashboard issues a bounded set of indexed queries (no full history scans) and
  derives weekly totals in memory from at most one week of shifts.
- Shift history is paginated (12 per page); notifications 15 per page.
- Swap opportunities are capped at 20 and filtered in SQL (published, future,
  authorized location, no existing open request).
- The session is resolved once per request via React `cache()` and shared by
  layout, metadata and page.
- Server Components keep client JavaScript to ~103 kB shared; no client data
  fetching library is required.

## 9. Directory map

```
workforce/
├── prisma/schema.prisma        # data model
├── prisma/seed.ts              # deterministic demo data
├── docs/                       # this documentation set
├── scripts/smoke.mjs           # end-to-end API smoke test
└── src/
    ├── app/
    │   ├── (root layout, globals.css, login)
    │   ├── app/                # authenticated employee app
    │   │   ├── (dashboard)/    # home
    │   │   ├── schedule/       # week · month · day · upcoming
    │   │   ├── shifts/         # history + [id] detail
    │   │   ├── availability/   # weekly + exceptions
    │   │   ├── manage/         # manager overview, time-off queue, board, rules
    │   │   ├── time-off/
    │   │   ├── swaps/
    │   │   ├── attendance/
    │   │   ├── notifications/
    │   │   └── profile/
    │   └── api/                # auth, time-off, swaps, availability, notifications, profile, manage
    ├── components/             # shell, cards, forms, dialogs, icons
    └── lib/
        ├── auth.ts             # sessions + employee context
        ├── api.ts              # envelope, errors, validation helpers
        ├── queries.ts          # session-scoped reads (employee + manager)
        ├── scheduling.ts       # availability evaluation and override rules
        ├── attendance.ts       # pure attendance status / metrics / correction rules
        ├── attendance-service.ts # clock actions, corrections, board and reports
        ├── time.ts             # timezone / calendar / duration helpers
        ├── domain.ts           # status vocabulary and lifecycle
        └── nav.ts              # navigation model
```

## 10. Notification pipeline

`src/lib/notifications.ts` is the only write path for notifications:

- `createNotification` checks preferences, inserts the dedup key, writes a
  `PENDING` row, then asks the delivery layer to send it.
- `NotificationChannel` is the provider boundary. `InAppChannel` is the only
  implementation; it marks the row delivered. Email/push would implement the
  same `send()` contract.
- `processNotificationQueue` retries due rows with fixed backoff and marks a row
  `FAILED` after five attempts. Attempts are written to
  `notification_delivery_log`.
- `runUpcomingShiftReminders` and `runMissingClockOutAlerts` are the scheduled
  work. There is no Redis or queue library: rows are the queue and
  `scripts/notify-worker.ts` is the worker (`npm run notify:run`, optional
  `--watch`). Production must schedule it.
- Announcements are created by managers; the audience is resolved from roles and
  locations on the server and each recipient gets an `ANNOUNCEMENT`
  notification.
