# Phase 16 — Production deployment preparation

Date: 2026-12-11. Status: **prepared and validated locally; not deployed.**
No public URL exists, because no hosting account or provider credentials were
available to this workspace. Nothing was exposed to the internet.

## 0. Prerequisite check — Phase 15 report

The full Phase 15 report was re-read, including section 7 (RLS), the
"remaining risks" table, "Still not measured", and section 6.

Two corrections to the brief's premises:

1. **The schedule-builder API does exist.** It was built in the Phase 15
   follow-up, after the first audit pass. `audit-scheduling.mjs` exercises
   create, edit, publish, cancel, double booking, lost updates and cross-tenant
   access against a real HTTP API and PostgreSQL. It passed 32/32 in Phase 15
   and 32/32 again in this phase (section 6). The statement "no schedule-builder
   API existed to test against" is correct only for the first audit pass.
2. **RLS is still not implemented.** 0 of 35 tables have row-level security.
   The audit check still fails. This phase did not silently relabel it. The
   accepted-risk decision and its reversal conditions stay in
   `docs/PHASE15_AUDIT.md` section 7. Task 2's RLS item is marked **not
   verified / accepted risk**, not done.

## 1. Production configuration

### Environment variables

`workforce/.env.production.example` names every variable the runtime reads. The
server validates them at startup in `src/lib/env.ts`, called from
`src/instrumentation.ts`.

| Variable | Required | Check |
| --- | --- | --- |
| `DATABASE_URL` | yes | present; `sslmode=require` or stronger in production |
| `APP_ORIGIN` | production | present, `https://`, used by the origin guard |
| `ALLOWED_ORIGINS` | no | each entry must be `https://` |
| `SESSION_TTL_HOURS` | no | 1–12 in production, default 8 |
| `LOG_LEVEL` | no | `debug` / `info` / `warn` / `error` / `silent` |
| `SHIFT_REMINDER_LEAD_HOURS` | no | parsed by the notification worker |
| `SEED_ALLOW_REMOTE` | no | never set in production |
| `DIRECT_DATABASE_URL` | no | documented for migrations; not read at runtime |

Fail-fast was checked, not assumed: starting the production build with a
`DATABASE_URL` that lacked `sslmode` produced
`Invalid production configuration: DATABASE_URL must set sslmode=require...` and
the server refused every request (health check returned 500 until fixed).

A deliberate test-only escape hatch, `ALLOW_INSECURE_DATABASE_FOR_TESTS=1`,
lets this sandbox run the production build against local PostgreSQL, which has
no TLS. It is not in the example file and must never be set on a real host.

### Database connections

- The application URL carries `connection_limit=10&pool_timeout=10`.
  Reasoning: this app is I/O-bound; each request uses 1–2 connections for tens
  of milliseconds. 10 pooled connections serve roughly 200–400 requests per
  second at the measured 30–50 ms query time, with headroom for the
  notification worker (`connection_limit=2`).
- Production uses the provider's pooler host (PgBouncer in transaction mode)
  for the app, and the direct host for `prisma migrate deploy`, because
  migrations need session-level features that transaction pooling rejects.
- The pool was exercised in this phase: the production build ran with
  `connection_limit=10` through every suite in section 6, including the
  concurrency races.

### Authentication

- Sessions are opaque 256-bit random tokens. Only a SHA-256 hash is stored. No
  JWT and no signing secret exist, so there is no signing key to rotate.
- Expiry is `SESSION_TTL_HOURS`, default 8 h in production (12 h in dev), and
  the cookie `Max-Age` follows it.
- Cookie flags observed from a live production-build response:
  `Secure; HttpOnly; SameSite=Lax; Path=/`.
- Rotation: to sign everyone out, `DELETE FROM "Session";`. To shorten the
  window, deploy a smaller `SESSION_TTL_HOURS`; existing rows keep their
  original expiry, so nobody is logged out mid-shift. A future signed-token
  design should use a key id so two keys can be valid during rotation.

### First account on an empty database

The demo seed refuses to run in production, and the app has no public sign-up.
Create the first account with the bootstrap script:

```bash
cd workforce
BOOTSTRAP_EMAIL=you@company.com BOOTSTRAP_NAME="Maya Chen" npm run bootstrap:admin
```

It asks for the password (hidden, at least 12 characters) unless you set
`BOOTSTRAP_PASSWORD`. Optional names: `BOOTSTRAP_ORG_NAME`,
`BOOTSTRAP_ORG_TIMEZONE`, `BOOTSTRAP_LOCATION_NAME`.

It creates one organization, one location, and an ADMIN user with the linked
employee record that sign-in requires. It refuses to run when the database has
any user, so it cannot add a second admin or touch existing data. Run it in the
host's shell with the service `DATABASE_URL`, then sign in and add the real
departments, positions and employees in the app.

#### When the host gives you no shell (Render free tier)

The same account can be created from a browser, with the temporary `/setup`
page and `POST /api/setup`. Both are inert unless `BOOTSTRAP_TOKEN` is set:

1. In the host dashboard, add an environment variable `BOOTSTRAP_TOKEN` with a
   random value of at least 16 characters. Redeploy so the service restarts.
2. Open `https://<your-app>/setup`, paste the same token, and fill in the email,
   your full name, and a password of at least 12 characters.
3. Sign in at `/login`.
4. Delete `BOOTSTRAP_TOKEN` in the dashboard. The page then says setup is turned
   off, and the endpoint returns 404.

The endpoint compares the token in constant time, limits failed attempts per
IP, and refuses once any user exists. It never deletes anything. If you do not
want the page to stay in the build, delete `src/app/setup` and
`src/app/api/setup` after the first sign-in.

### Logging

- `src/lib/log.ts` writes one JSON object per line: `ts`, `level`, `event`, and
  for requests `requestId`, `method`, `path`, `status`, `durationMs`.
- The path is logged without the query string, so filters and search terms are
  not recorded.
- `x-request-id` is accepted from the caller when it is 8–64 safe characters,
  otherwise generated; every API response echoes it.
- `LOG_LEVEL` filters output; errors and warnings go to stderr.
- PII/token check: the only `console.*` calls in `src/` are the logging module
  and the client-side error boundary. No request body, email, cookie, token,
  password or full Prisma error object is logged. The Prisma error path logs
  only the error class and a 300-character message, because Prisma messages can
  contain parameter values.

Observed line:
`{"ts":"2026-12-11T10:40:50.355Z","level":"info","event":"http_request","requestId":"...","method":"POST","path":"/api/auth/login","status":200,"durationMs":90}`

### Error monitoring — proposal, not integrated

Options:

1. **Self-hosted GlitchTip** (Sentry-compatible, MIT). No per-event cost, data
   stays on our infrastructure, but we must run and patch another service.
2. **Hosted Sentry** (paid above the free tier). Least work, best alerting,
   but a third-party processor and a paid subscription.
3. **No tool, logs only.** Cheapest, but no grouping, alerting or stack
   correlation.

Recommendation: start with **self-hosted GlitchTip** on a small instance, using
the DSN in the host's secret store. It fits the existing "no paid third-party
service without approval" rule and keeps tenant data in our infrastructure.
Sentry SaaS is the alternative if the team prefers to buy operations time.

No monitoring service was integrated. This needs your explicit approval.

### Health check

`GET /healthz` runs `SELECT 1` through the application pool.

- Database up: `200 {"status":"ok","db":"up","checkedInMs":1}`.
- Database unreachable (second server pointed at a closed port):
  `503 {"status":"error","db":"down"}`.

## 2. Database

### Sizing

Measured at the 200-employee / 4,000-shift fixture: **24 MB** database, 35
tables, 4,000 shifts, 2,800 timesheet rows. At 10× that volume, the working set
still fits in memory on the smallest managed tier.

Recommended start: managed PostgreSQL 16, 1 vCPU / 2 GB RAM / 20 GB SSD,
automatic storage growth, 100 max connections, PITR enabled. Scale storage and
connections before CPU; the workload is small queries, not analytics.

### Indexes carried over

All Phase 15 constraints and indexes are in the migrated schema:
`shift_employee_no_overlap` (exclusion on employee + time range),
`shift_ends_after_start`, the one-open-session/one-open-swap partial unique
indexes, and the dedupe unique key. A fresh database showed 5 migrations and 35
tables. The restore test confirmed both shift constraints exist after restore.

### Backups and the test restore

Policy for the managed host:

- Continuous WAL archiving / PITR, 7-day window (RPO ≤ 5 minutes).
- Daily full backup, 30-day retention.
- Monthly restore drill into a scratch instance.

**Restore performed in this phase** (local PostgreSQL, physical backup because
`pg_dump` is not part of the embedded distribution):

1. Inserted a marker organisation (`restore-probe-org`) and recorded counts:
   2 organisations, 8 employees, 81 shifts, 33 attendance records,
   76 notifications, 30 timesheet entries.
2. Clean shutdown (`pg_ctl stop -m fast`), copied `.pgdata` (143,633,440 bytes).
3. Restarted, deleted the marker (organisations: 1).
4. Stopped, replaced `.pgdata` with the copy, started.
5. Result: marker present again, counts identical to step 1, and both
   `shift_employee_no_overlap` and `shift_ends_after_start` present.

This proves the backup is restorable and complete. It does not prove the
host's PITR; that drill must run once against the real provider.

### Migration procedure

- `prisma migrate deploy` runs as a gated CI/CD step after lint, typecheck,
  tests and build (section 5). It runs against the direct (non-pooled) URL.
- Rollback: migrations are forward-only. A failed migration is recovered by
  restoring the pre-deploy snapshot/PITR point, fixing the migration, and
  re-running. Every migration runs in a transaction, so a mid-file failure
  leaves no half-applied tables (PostgreSQL DDL is transactional).
- Lock check: `scripts/migration-check.mjs` scans migration SQL for
  `ADD COLUMN NOT NULL` without a default, `ALTER COLUMN TYPE`, `SET NOT NULL`,
  `ADD CONSTRAINT`, `DROP COLUMN`, non-concurrent `CREATE INDEX` and
  `CREATE EXTENSION`, then compares each affected table with PostgreSQL row
  estimates. `--strict` fails when an affected table is above the threshold
  (default 10,000 rows).
  Current run: the Phase 15 `Shift` exclusion constraint shows as
  `ADD CONSTRAINT ... on Shift — 8,075 rows (estimate)`. That migration is
  already applied; the finding documents that it took a table scan and lock at
  the time. Any future migration touching `Shift` must be planned in a
  maintenance window or split into backfill + `VALIDATE CONSTRAINT`.

### RLS

Not implemented. 0 of 35 tables. The API audit still reports it as the one
failing (Medium) check. The accepted-risk argument, and the four conditions
that would reverse it, stay in `docs/PHASE15_AUDIT.md` section 7. It is listed
as an outstanding production requirement, not as verified.

### Recovery runbook

See `docs/RUNBOOK.md`.

## 3. Hosting choice

Questions answered from the code:

1. **Background worker:** required. `scripts/notify-worker.ts` delivers the
   queue, sends shift reminders inside the lead window and raises missing
   clock-out alerts. It is designed to run every few minutes. A pure
   serverless host with a 10–60 s function limit is a poor fit for the
   reminder scan (up to 500 shifts) and the delivery loop.
2. **Real-time:** none. In-app notifications are database rows fetched on page
   load/refresh. There is no websocket.
3. **Tenants:** one organisation in the demo; the schema is multi-tenant. The
   expected launch size is tens of tenants, not thousands, so a managed
   PostgreSQL add-on is sufficient.

**Choice: Render.** Technical reasons:

- A persistent Node web service has no per-request timeout, so the 4,000-shift
  publish (measured ~3.9 s) and reminder runs are safe.
- Native cron jobs run `npm run notify:run` without a separate scheduler host.
- Managed PostgreSQL with PITR and connection pooling is part of the platform,
  so the database does not need a second vendor.
- Deploys are triggerable from CI with a signed deploy hook, which fits the
  hard-gated pipeline.

If Render turns out wrong:

- Railway: same shape (container + cron + managed Postgres); only the deploy
  hook and env names change.
- Fly.io or a VPS: we would run the worker under systemd/cron and manage
  PostgreSQL backups ourselves; the recovery runbook and migration gate stay
  the same.
- Vercel is ruled out as the primary host by the worker requirement, not by
  cost or popularity. A hybrid (Vercel app + external worker) would split the
  notification code path and add a second deploy, so it is not recommended.

## 4. Security checklist

| Item | Result | Evidence |
| --- | --- | --- |
| HTTPS enforced at the edge | **Not verified** | No host deployed. `APP_ORIGIN` is required to be `https://` at startup. |
| HSTS header | Pass (build) | `Strict-Transport-Security: max-age=31536000; includeSubDomains` present on the production build |
| Cookie `Secure`, `HttpOnly`, `SameSite` | Pass | Live response: `Secure; HttpOnly; SameSite=Lax; Path=/` |
| Session expiry shorter than dev | Pass | 8 h production default vs 12 h dev; cookie `Max-Age=28800` |
| No secrets in git history | Pass | `git log --all -p -- workforce` and tracked-file scan: only local `postgres:postgres@127.0.0.1` examples; no tracked `.env`, key or token |
| CORS locked, no wildcard | Pass | No `Access-Control-Allow-Origin` is ever emitted; a foreign `Origin` on a state-changing API call returns 403 |
| Login rate limit | Pass | 8 wrong passwords → 401, 9th → 429. Limit: 8 failures per 15 min per IP+email, cleared on success |
| Password-reset rate limit | N/A | No password-reset feature exists |
| Public API beyond login | N/A | Every other API requires a session; pages are session-gated |
| Seed/demo accounts removed | Pass by guard | `prisma/seed.ts` refuses `NODE_ENV=production` and refuses non-local databases without `SEED_ALLOW_REMOTE=1` |
| Dependency audit | **Open risk** | `npm audit --omit=dev`: 4 high (Prisma CLI/config chain), 0 critical. Full audit: +2 critical in Vitest, test-runner only. Needs the Prisma 7 / Vitest major upgrade. |
| CSP | **Open risk** | Not added; needs a nonce/hash setup for Next inline scripts |

## 5. CI/CD

`.github/workflows/workforce-ci.yml`:

1. `npm ci`
2. Lint (`eslint`, 0 errors, 8 warnings)
3. Typecheck
4. `prisma migrate deploy` on a fresh PostgreSQL 16 service
5. Unit and integration tests
6. `next build`
7. Migration dry-run: `prisma migrate diff --exit-code` must report zero drift
8. Lock-risk check (`migration-check.mjs --strict`)
9. Deploy job, `needs: verify`, only on `main`, only when
   `WORKFORCE_DEPLOY_ENABLED=true`, behind the `production` GitHub environment:
   apply production migrations, then POST the host deploy hook.

Every stage is blocking; there is no `continue-on-error`. Secrets used:
`WORKFORCE_PRODUCTION_DATABASE_URL` and `WORKFORCE_DEPLOY_HOOK_URL`, read from
the GitHub secret store, never written to the repo.

**Staging does not exist.** This is flagged as a required follow-up: the
workflow should gain a staging environment and Task 6 should run there before
production. Task 6 below therefore ran against a local production build, not
staging.

## 6. Validation (Task 6)

Environment: `next start` production build on this machine, PostgreSQL 16,
`connection_limit=10`, `SESSION_TTL_HOURS=8`, HTTPS origin configured. This is
**not** a deployed or staging environment.

| Area | Command / check | Result |
| --- | --- | --- |
| API smoke (auth, employee, schedule, swap, attendance, timesheets, notifications, pages) | `BASE_URL=http://127.0.0.1:3002 node scripts/smoke.mjs` | **163/163 passed** |
| Scheduling and employee isolation | `node scripts/audit-scheduling.mjs` | **32/32 passed** |
| Concurrency (swaps, breaks, clock-in, approvals, recalculation) | `node scripts/audit-concurrency.mjs` | **16/16 passed** |
| API + tenant isolation | `node scripts/audit.mjs` | 94 checks: 92 passed, 1 skipped, **1 failed (RLS, accepted Medium)** |
| Unit | `vitest run` | 107/107 |
| Typecheck | `tsc --noEmit` | clean |
| Lint | `eslint .` | 0 errors, 8 warnings |
| Build | `next build` | success |
| Health, DB up | `curl /healthz` | 200 `{"status":"ok","db":"up"}` |
| Health, DB down | second server, closed DB port | 503 `{"status":"error","db":"down"}` |
| Origin guard | POST login with `Origin: https://evil.example` | 403 |
| Login rate limit | 9 wrong passwords | 401 ×8, then 429 |
| Cookie flags | login response | `Secure; HttpOnly; SameSite=Lax` |
| Structured logs + request id | login request | one JSON line with `requestId`, no query string |
| Backup restore | stop/copy/restore | marker row back, counts identical, constraints present |

Scheduling concurrency was re-exercised under the pooled production
configuration: two simultaneous shift writes for one employee return 201/409,
a raw overlapping insert is rejected by the exclusion constraint, a stale
`expectedRevision` returns 409, and three simultaneous publishes publish once.
These passed with the 10-connection pool; no locking difference appeared.

Not verified, because it needs a real deployment: HTTPS/HSTS at the edge,
provider PITR, cross-tenant access against the live database, mobile
responsiveness against the deployed URL, and host-specific connection-pooler
behaviour.

Fixture fix made during this phase: `smoke.mjs` now closes any pre-existing open
attendance session/break for Maya and cancels seeded overlapping shifts before
creating its own. The seed opens a live session for whoever is on shift at
seed time; at some hours that employee was Maya, which made two attendance
checks fail. No assertion was relaxed; the suite went from failing at this hour
to 163/163.

## 7. Outstanding production requirements

1. **Deploy**: needs a Render account (or your chosen host), the provider
   project, `WORKFORCE_PRODUCTION_DATABASE_URL`, the deploy hook secret, TTLs
   and DNS. No URL can be reported until this exists.
2. **RLS**: not implemented. Accepted risk (Medium) with reasoning in
   `docs/PHASE15_AUDIT.md` §7. Reversal conditions listed there.
3. **Staging environment**: does not exist. Task 6 must be repeated there
   before production traffic.
4. **Error monitoring**: proposal only; needs your approval before integration.
5. **Dependency majors**: Prisma 7 and Vitest 4/5 (4 high in the production
   tree are CLI/config code; 2 critical are the test runner).
6. **Shared rate-limit store**: the login limiter is in-process; two instances
   would allow twice the attempts. Needs Redis or a database-backed counter
   before horizontal scaling.
7. **CSP** and a CSRF token (currently `SameSite=Lax` + JSON-only + origin
   guard).
8. **Password reset** does not exist.
9. **Provider PITR drill** and **managed-Postgres connection-pooler test**:
   cannot run before a host exists.
10. **Demo accounts**: the seed refuses production, but if the database is ever
    seeded by mistake, `Employee123!` accounts must be deleted immediately.
