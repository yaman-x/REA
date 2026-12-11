# Production runbook

Targets: RPO ≤ 5 minutes (continuous WAL/PITR), RTO ≤ 2 hours for a full
restore. The application is a single Next.js server plus PostgreSQL; the
notification worker runs from cron.

## Who does what

- **On-call engineer**: first responder, declares an incident, runs the steps.
- **Database owner**: approves and performs a production restore. A restore is
  a destructive action and needs two people to agree (on-call + database owner).
- **Release owner**: owns the last deploy and the rollback decision.

Triggers: `/healthz` returns 503 for 2 minutes, error rate above 1% for 5
minutes, a failed migration, or data loss/corruption reported by a tenant.

## 1. Check the service

```
curl -sS https://<host>/healthz
```

- `200 {"status":"ok","db":"up"}` — app and database reachable.
- `503 {"status":"error","db":"down"}` — app process is up, database is not.
  Go to step 3.

Correlate a report with the `x-request-id` response header and the JSON log line
`{"event":"http_request", ...}`.

## 2. Application down, database up

1. Check the host deploy log and the last release.
2. If the last deploy is the cause, roll back to the previous release in the
   host dashboard (Render: "Rollback" to the previous deploy). No database
   change is needed unless the release included a migration.
3. If a migration is involved and it completed, do **not** roll the app back to
   a version that does not understand the schema. Fix forward or restore from a
   snapshot (step 4).

## 3. Database unreachable

1. Check the provider status page and the database metrics (connections, CPU,
   disk).
2. If connections are exhausted, restart the app service to clear the pool.
   Check that the app URL has `connection_limit=10` and that the pooler host is
   used, not the direct host.
3. If the database is down, wait for the provider's automatic recovery. If it
   does not recover in 30 minutes, start a restore (step 4).

## 4. Restore from backup

1. Pick the target time (last known good, before the incident).
2. In the provider console, create a new database from PITR at that timestamp,
   or restore the latest daily backup.
3. Point a staging app instance at the restored database and run:
   - `curl -sS https://<staging>/healthz` → 200
   - `node scripts/smoke.mjs` with `BASE_URL` set to staging → 163/163
4. Only after that passes, repoint production `DATABASE_URL` to the restored
   database and restart the web service and the worker.
5. Verify: `/healthz` 200, one manager login, one employee login, one schedule
   page, one timesheet page.
6. Record the incident, the chosen timestamp and the data loss window.

Expected time: 45–90 minutes with a managed PITR restore, 2 hours worst case.

This exact procedure was exercised locally in Phase 16 with a physical copy:
marker row restored, all table counts identical, and both shift constraints
present. See `docs/PHASE16_DEPLOYMENT.md` §2.

## 5. Failed migration

Migrations are forward-only and each file runs in a transaction. A failure
leaves the schema at the previous migration.

1. Do not re-run blindly. Read the migration error in CI and in the host log.
2. If the transaction rolled back, fix the SQL, add a new migration, and let the
   pipeline re-run.
3. If the schema is partially changed (should not happen with PostgreSQL DDL),
   restore the pre-migration snapshot, then fix forward.
4. Before any migration that touches a large table, run
   `node scripts/migration-check.mjs --strict` and schedule a maintenance
   window if it reports a locked table.

## 6. Notification worker

The worker runs `npm run notify:run` every 5 minutes from the host cron.

- Check the last cron run in the host dashboard.
- A stuck queue shows as `PENDING` rows older than 15 minutes:
  `SELECT count(*) FROM "Notification" WHERE "deliveryStatus" = 'PENDING' AND "createdAt" < now() - interval '15 minutes';`
- Failed deliveries are visible to managers under notifications; retrying from
  that screen resets the attempt counter.
- Re-running the worker is safe: dedupe keys prevent duplicate messages.

## 7. Tenant isolation incident

If a tenant reports seeing another tenant's data:

1. Preserve logs and the request id.
2. Disable the affected account (`User` row) rather than deleting data.
3. Reach the database owner; check whether RLS is still absent (it is, as of
   Phase 16) and audit the query path for a missing `organizationId`.
4. Add a regression test that reproduces the cross-tenant read before fixing.
