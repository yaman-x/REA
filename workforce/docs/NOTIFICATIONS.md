# Notifications and communication

Phase 14 adds one provider-independent notification pipeline: an in-app
channel, a database-backed queue, duplicate prevention, retry handling,
reminders and manager announcements. No external service (email, SMS, push) is
integrated.

## Data model

| Table | Purpose |
| --- | --- |
| `notifications` | One row per recipient. `deliveryStatus` (`PENDING` / `DELIVERED` / `FAILED`), `attempts`, `lastError`, `nextAttemptAt`, `relatedEntityType`, `relatedEntityId`, `dedupeHash`, `readAt`. |
| `notification_dedup_keys` | Unique on `(recipientUserId, type, relatedEntityId, versionHash)`. This is the correctness guard, not a pre-check. |
| `notification_delivery_log` | One row per attempt: `attemptNumber`, `status`, `errorMessage`, `attemptedAt`. |
| `notification_preferences` | `(userId, notificationType)` unique, `inAppEnabled`. A future channel adds a column or a row keyed by channel, not a new table. |
| `announcements` | `authorId`, `targetType` (`ALL` / `ROLE` / `LOCATION`), `targetValue`, `expiresAt`, plus the existing `locationId` / `authorName`. |

`notifications.employeeId` remains the recipient. Every recipient is an
employee, and the user id is derived (`employee.userId`) for the dedup key.

Announcement recipients also receive a normal `ANNOUNCEMENT` notification, so
the bell and the announcement feed stay consistent.

## Channels

```ts
interface NotificationChannel {
  name: string;
  send(notification): Promise<DeliveryResult>;
}
```

`InAppChannel` is the only implementation. It writes `DELIVERED` /
`deliveredAt`. Adding email later means implementing the same interface and
registering it in `deliverNotifications`; no schema rewrite is needed.

## Duplicate prevention

`createNotification` hashes the event version (`dedupeVersionHash(type,
relatedEntityId, version)`) and inserts the dedup row with
`createMany({ skipDuplicates: true })`, which Prisma compiles to
`ON CONFLICT DO NOTHING` on PostgreSQL. The notification row is only created
when that insert actually inserted. Consequences:

- A retried request or a double-clicked action creates one notification.
- The reminder worker can run twice (or concurrently) for the same shift and
  lead window without a second reminder. The version includes the lead hours
  (`shift-reminder:24`), so the 24h and 2h reminders are distinct events.
- Two different code paths that fire the same event collapse to one row.

## Delivery and retries

Delivery is a write, so retries cover write failures, not "the employee has
not opened the app".

- Backoff: 1 minute, 5 minutes, 15 minutes, 1 hour, 4 hours.
- Maximum 5 attempts, then `FAILED` with `attempts` and `lastError` recorded.
- Every attempt writes a `notification_delivery_log` row.
- `FAILED` rows appear at **Team & approvals → Notification health**, with the
attempt log and a retry button. A retry resets the attempt counter and
delivers immediately. Failed rows do not appear in the employee's list or
unread count, because they were never delivered.

## Background work

There is no queue library and no Redis. The notification table is the queue and
the worker is `scripts/notify-worker.ts`:

```bash
npm run notify:run            # one pass
npm run notify:run -- --watch # one pass now, then every 60s
```

A pass delivers due `PENDING` rows, creates upcoming-shift reminders and raises
missing clock-out alerts. Production must schedule it (cron or systemd timer,
every few minutes). Manager-facing equivalent: `POST
/api/manage/notifications/run`, which is scoped to the calling manager's
organisation so one tenant cannot make another tenant's employees receive
notifications. The worker script runs without a scope and serves every tenant.

`SHIFT_REMINDER_LEAD_HOURS` (default `24,2`) sets the lead windows.

## Event triggers

| Event | Trigger point | Status |
| --- | --- | --- |
| Swap requested | `POST /api/swaps` and open offers | wired |
| Swap approved / rejected / cancelled / expired | swap review and respond routes | wired |
| Time-off submitted | `POST /api/time-off` (same transaction) | wired |
| Time-off approved / rejected | `POST /api/manage/time-off/:id/review` (same transaction) | wired |
| Late clock-in (manager alert) | `clockIn` in `attendance-service.ts` | wired |
| Missed clock-out | `runMissingClockOutAlerts` worker pass | wired |
| Upcoming shift reminder | `runUpcomingShiftReminders` worker pass | wired |
| Manager announcement | `POST /api/manage/announcements` | wired |
| Shift assigned / schedule published / changed / cancelled | no endpoint exists yet | **not wired** |

The shift builder (create/edit/publish/cancel) is still pending, so those four
notification types exist and render in the UI but have no action site to hook
into. Wiring them is part of the schedule-builder phase; no placeholder
endpoint was invented.

The project has no domain-event bus. Notifications are called directly at each
action site. Time-off submit/review write the notification inside the same
`prisma.$transaction` as the status change. Swap and attendance writes happen
after their state change in the same request; they are not fire-and-forget
network calls.

## Preferences

Every type has an in-app toggle except the critical set: shift assignment and
changes, time-off decisions, swap updates, timesheet decisions and flags,
attendance corrections, and missing clock-out. Disabling a type stops the row
from being created at all. Unknown types and critical types return `400`.

## Targeting

Targeting is resolved on the server when the announcement is created:

- `ALL` — every active employee in the organization.
- `ROLE` — employees whose user role matches (`EMPLOYEE`, `MANAGER`, `ADMIN`).
- `LOCATION` — employees whose primary or additional location is the target.

An unknown role or a location outside the organization is rejected. The client
never decides who sees an announcement; it only renders what the query returns.
`expiresAt <= now` announcements are excluded from the employee feed and from
reminders.

## Tests

- `src/lib/notifications.test.ts`: dedupe hash stability, retry state machine
  (backoff, max attempts, terminal failure), critical-type set, target
  validation, reminder lead parsing.
- `scripts/smoke.mjs`: own-notification reads, cross-employee read denial,
  employee denial on manager endpoints, failed row visible and retryable,
  role- and location-targeted audience checks, server-side target rejection,
  expiry disappearing from the feed, preference rules, reminder job run twice
  and concurrently, time-off manager notification, page renders and redirects.

## Known limits

- In-app only. Email, SMS and push are not integrated.
- No digest-style summary. Only reminders and missing clock-out alerts are
  scheduled.
- Delivery failures are visible to managers but not alerted on.
- The worker runs on the app host. There is no queue depth metric or dead-letter
  view beyond the failure list.
