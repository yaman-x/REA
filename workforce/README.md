# REA Workforce — Employee & Manager App

A mobile-first workforce app: employee dashboard, schedule, shift history,
availability, time off, shift swaps, self-service attendance, notifications and
profile, plus manager availability review, leave approvals, swap approval with
real reassignment, a live attendance board, correction decisions, attendance
reports/CSV, staffing shortages and configurable scheduling and attendance rules.
Phase 13 adds pay-period timesheets: overtime policies, recalculation from
attendance, corrections with an audit log, approval locking and CSV export.
Phase 14 adds notifications and announcements. Phase 15 is an independent
security, concurrency, isolation and performance audit; its findings and fixes
are in [docs/PHASE15_AUDIT.md](docs/PHASE15_AUDIT.md).
All of it is backed by PostgreSQL and a real API.

This app is self-contained under `workforce/` and is independent of the
reverse-engineering tool in the repository root. Do not merge it into `src/`.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript (strict) · Prisma 6 · PostgreSQL

## Setup

```bash
cd workforce
npm install
npm run db:up           # local PostgreSQL 19 on 127.0.0.1:55432 (embedded binaries)
npm run setup           # prisma migrate deploy + deterministic demo data
```

`npm run db:up` starts a real PostgreSQL server from the `embedded-postgres`
dev dependency because the build sandbox has no system PostgreSQL. It keeps
running until stopped. In production, set `DATABASE_URL` to a managed
PostgreSQL instance and run `npm run db:migrate && npm run db:seed`.

The database URL lives in `.env`
(`DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55432/workforce?schema=public"`).
Migrations are versioned in `prisma/migrations/` and applied with
`prisma migrate deploy`.

## Run

```bash
npm run dev             # http://localhost:3000
npm run build && npm start
```

Demo accounts (development seed):

| Employee | Email | Password |
| --- | --- | --- |
| Maya Chen — Server, Downtown Bistro | `maya.chen@rea-demo.test` | `Employee123!` |
| Luis Ortega — Barista, Downtown Bistro | `luis.ortega@rea-demo.test` | `Employee123!` |
| Priya Raman — Line Cook, Harbor Kitchen (Pacific) | `priya.raman@rea-demo.test` | `Employee123!` |
| Alex Rivera — Bar Manager (manager tools) | `alex.rivera@rea-demo.test` | `Employee123!` |

## Checks

```bash
npm run typecheck       # tsc --noEmit
npm test                # vitest: time, DST, availability, swap, attendance, timesheet and notification rules (107)
npm run build           # production build
node scripts/smoke.mjs  # API + authorization smoke test (163 checks, needs a server)
npm run notify:run      # notification worker: queue, reminders, missing clock-out (needs a server or cron)
```

Phase 15 audit suites (need a seeded database and a running server, except the
service suite which needs the database only):

```bash
npm run audit:api           # auth, RBAC matrix, tenant isolation, injection, XSS, CSRF, notifications, DB constraints
npm run audit:concurrency   # races: clock-in, breaks, swap claim/approve, time-off decision, timesheet decisions, recalculation, journey
npm run audit:service       # dedupe under 20 writers, retry policy, overtime/rounding, timezone and DST
npm run audit:scheduling    # employee/shift APIs: double booking, publish and cancel races, lost update, tenant isolation
npm run audit:perf          # 200 employees, 4000 shifts: p50/p95, 12-way concurrency, pages, pagination
npm run audit:queries       # Prisma query counts per request (needs PRISMA_LOG_QUERY=1 on the server)

# Production: configuration, deployment gate and health endpoint
#   .env.production.example   every runtime variable
#   GET /healthz              checks the database, 503 when unreachable
#   docs/PHASE16_DEPLOYMENT.md  hosting, security, CI/CD, validation
#   docs/RUNBOOK.md             backup, restore and incident steps
```

The raw audit output is written to `audit-results/*.json`.

## Documentation

- [docs/SYSTEM_ARCHITECTURE.md](docs/SYSTEM_ARCHITECTURE.md)
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
- [docs/API_SPECIFICATION.md](docs/API_SPECIFICATION.md)
- [docs/PERMISSION_MATRIX.md](docs/PERMISSION_MATRIX.md)
- [docs/SCHEDULING_ENGINE.md](docs/SCHEDULING_ENGINE.md)
- [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md)
- [docs/TIMESHEET_ENGINE.md](docs/TIMESHEET_ENGINE.md)
- [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md)
- [docs/PHASE15_AUDIT.md](docs/PHASE15_AUDIT.md) — independent audit report

## Scope limits (deliberate)

- Attendance is time-clock only: no biometrics or GPS. Location verification,
  when enabled, is a server-checked workplace selection.
- Timesheets are an hours tool, not a payroll or compliance product. No pay
  amounts are calculated and no legal payroll compliance is claimed. The CSV is
  an hours hand-off; a payroll system still applies rates, taxes and deductions.
- Overtime policy rounding and thresholds are per organization, not per state or
  union agreement. Break rules follow the recorded unpaid breaks by default.
- Availability changes apply immediately (no approval queue). The manager board
  shows conflicts and the scheduler enforces them through the policy.
- A manager can review swaps for the whole organization. Per-location manager
  scoping is not modelled yet.
- The schedule builder (create/edit/publish shifts) is still pending. Swaps
  validate and reassign existing published shifts only. There is also no
  employee-management API yet; phases 1–8 exist as seeded data and services.
- Open give-away offers appear in the employee swap list. Only targeted requests
  and later status changes create a notification.
- Notifications are in-app only. No email, SMS or push provider is integrated.
  The reminder worker needs a cron or systemd schedule in production.
- Shift assignment and schedule publish/change/cancel notifications have no
  trigger yet because the schedule builder is still pending.
- Profile photos need object storage, which is not configured.
- The local PostgreSQL server is a development convenience. Production needs a
  managed PostgreSQL instance and a backup/restore plan.
- Timesheet recalculation is a manager action. There is no scheduler that
  calculates automatically at period close.
