# Scheduling Engine and Time Model

## 1. Storage model

A shift is stored as:

| Column | Meaning |
| --- | --- |
| `startAt`, `endAt` | Absolute UTC instants (the only authoritative times) |
| `timezone` | IANA zone of the location at the time of scheduling |
| `businessDate` | `YYYY-MM-DD` of `startAt` **in `timezone`** |
| `breakMinutes` | Unpaid break |
| `status` | `SCHEDULED` / `CANCELLED` |
| `publishedAt` | Set when the schedule is published; `NULL` hides the shift from employees |

Weeks run **Monday → Sunday**. `Schedule.weekStart` is the Monday of the week in
the location's business-date convention.

## 2. Why absolute instants

Wall-clock strings (“22:00”) cannot express overnight shifts or daylight-saving
transitions. Storing instants means:

- An overnight shift is simply `startAt` on day D and `endAt` on day D+1; no
  special case is needed to render it.
- A shift that spans a DST change has a correct *elapsed* duration (9 hours across
  “fall back”, 7 hours across “spring forward”).
- Two locations in different timezones can be compared and sorted directly.
- The employee's display timezone only affects formatting, never the shift itself.

## 3. Conversion helpers (`src/lib/time.ts`)

| Helper | Purpose |
| --- | --- |
| `businessDate(instant, tz)` | `YYYY-MM-DD` in a zone |
| `minutesSinceMidnight(instant, tz)` | greeting / clock math |
| `zonedTimeToUtc(dateISO, h, m, tz)` | wall clock → instant (scheduler, seed) |
| `tzOffsetMs(instant, tz)` | offset lookup |
| `formatTime(instant, tz)` | “4:00 PM” |
| `formatShiftRange(start, end, tz, businessDate)` | “10:00 PM – 6:00 AM (+1 day)” |
| `timeZoneAbbreviation(instant, tz)` | “EST”, “PDT” |
| `elapsedMinutes`, `paidMinutes` | durations on absolute instants |
| `startOfWeekISO`, `weekDatesISO`, `monthGridISO`, `addMonthsISO` | calendar math on business dates |

Calendar math uses UTC-noon `Date` objects keyed to `YYYY-MM-DD` strings, so a
month grid can never drift because of the server's local zone.

### DST behaviour

`zonedTimeToUtc` computes the naive instant, applies the zone offset, then
re-checks the offset at the resulting instant and re-applies if a transition was
crossed. For the ambiguous hour when clocks go back, the earlier instant wins;
for the skipped hour when clocks go forward, the post-transition offset is used.
The unit tests assert 9-hour and 7-hour overnight shifts across both transitions.

## 4. Publication rules

A shift is **visible to the employee** only if:

```ts
shift.employeeId === session.employee.id
&& shift.publishedAt != null
&& shift.schedule.status === "PUBLISHED"
```

This is encoded once in `visibleShiftWhere()` (`src/lib/queries.ts`) and reused by
every read path: dashboard, schedule, history, shift detail, swap eligibility.

## 5. Shift lifecycle

`shiftLifecycle(shift, now)` derives a presentation state:

| State | Rule |
| --- | --- |
| `cancelled` | `status = CANCELLED` (wins over timing) |
| `in_progress` | `startAt <= now < endAt` |
| `completed` | `endAt <= now` |
| `upcoming` | otherwise |

Cancelled shifts never contribute to hour totals.

## 6. Derived values

- **Paid minutes** = `(endAt − startAt) − breakMinutes` (floored at 0).
- **Weekly summary** = sum of paid minutes for the Monday–Sunday window plus the
  distinct business dates worked.
- **Next day off** = first date after today, within 30 days, with no scheduled
  shift (computed from a light `distinct businessDate` query).
- **Next shift** = earliest `SCHEDULED`, published shift with `startAt >= now`.
- **Countdown** = absolute `startAt`/`endAt` epoch values passed to the client and
  compared with `Date.now()`; timezone-independent by construction.

## 7. Availability-aware assignment checks

`src/lib/scheduling.ts` is the single source of truth for availability rules and
is shared by the manager board, the shift-check API and the seed script. It is
pure: callers resolve the employee, shift and policy, then pass plain values.

### Evaluation

`evaluateShiftAvailability({ shift, timeZone, weekly, exceptions, approvedTimeOff })`
returns `{ status, conflicts[] }` where each conflict has `{ date, code, message }`:

| Code | Rule |
| --- | --- |
| `UNAVAILABLE_DAY` | The date is marked unavailable (dated exception wins over the weekly pattern) |
| `OUTSIDE_WINDOW` | The shift segment on that date is not fully inside the availability window |
| `APPROVED_TIME_OFF` | An approved request covers the date (when policy enables it) |

Key behaviours:

- The shift is split at local midnight in the employee's display timezone, so a
  22:00–06:00 shift is checked against **both** dates it touches.
- A dated `AvailabilityException` replaces the weekly window for that date.
- A weekday with no saved row, or an available row with no times, means all day.
- Wall-clock minutes come from `Intl`, so DST transitions cannot shift a window.
- `timeOffBlocksAssignment` lets the organization stop treating approved leave
  as a conflict.

### Enforcement policy

`SchedulingPolicy` (one row per organization) controls the outcome through
`decideShiftAssignment({ evaluation, policy, override })`:

| Mode | Conflict result | Override |
| --- | --- | --- |
| `STRICT` | Blocks unless a valid override | Allowed when `allowOverride`; note required when `requireOverrideNote` |
| `WARN` | Assignment allowed, conflict kept | Optional |
| `OFF` | Availability ignored | Not needed |

A blocked attempt still writes `CONFLICT` and the check timestamp to the shift,
so managers can see it. The manager board re-evaluates every shift on read; a
stored override is honoured only while `availabilityCheckedAt` is newer than the
latest availability/leave change, so a new exception invalidates a stale
override.

## 8. Swap and replacement validation

`src/lib/swap-engine.ts` applies the assignment rules to a proposed replacement.
The server must pass every check before a request is saved, accepted or
approved:

| Check | Rule |
| --- | --- |
| Shift status | `SCHEDULED`, future, parent schedule `PUBLISHED` |
| Employee status | `ACTIVE` |
| Location permission | Shift location is in the employee's `EmployeeLocation` set or primary location |
| Position qualification | `Shift.positionId` matches the employee's position (when the shift has one) |
| Department eligibility | `Shift.departmentId` matches the employee's department (when set) |
| Availability and leave | `evaluateShiftAvailability` for every date the shift touches |
| Overlap | No other scheduled shift overlaps the proposed shift |
| Rest period | Gap to the nearest shift is at least `SchedulingPolicy.minimumRestMinutes` |
| Weekly hours | Scheduled paid minutes plus the new shift stay at or below `maxWeeklyMinutes` when configured |

A direct exchange is validated in both directions. The offered shift must suit
the replacement, and the exchange shift must suit the requester. Both shifts are
updated with one transaction and one conditional update per shift.

Availability policy (`STRICT` / `WARN` / `OFF`) applies to the manual
availability check. Swaps always block on a hard conflict: an employee cannot
accept, and a manager cannot approve, a swap that fails availability. This is
deliberate. A swap must not bypass the schedule rules.

## 9. Attendance vs scheduled time

Attendance stores real absolute instants, separate from the scheduled shift:

| Value | Source |
| --- | --- |
| `scheduledStartAt`, `scheduledEndAt` | Snapshot of the shift at clock-in |
| `clockInAt`, `clockOutAt` | Actual punches |
| `breakMinutes` | Sum of completed unpaid breaks |
| `paidBreakMinutes` | Sum of completed paid breaks |

All calculations run on the server (`src/lib/attendance.ts`, pure and unit
tested), never in the browser:

```
net working minutes = (clock-out − clock-in) − unpaid break minutes
```

Paid breaks stay inside net working time. An open break is reported as an
exception and is excluded from break totals until it is closed. Elapsed time is
computed from instants, so an overnight shift or a DST transition is already
correct: 22:00→06:00 is 8 hours on a normal night, 7 hours across “spring
forward” and 9 hours across “fall back”.

### Status model

`attendanceStatus()` derives one state per shift/session from the policy:

| State | Rule |
| --- | --- |
| `SCHEDULED` | Shift not started yet |
| `NOT_CLOCKED_IN` | Started, inside `missedClockInMinutes` |
| `MISSED_CLOCK_IN` | Past that window, before `absenceAfterMinutes` |
| `ABSENT` | Past the absence window and still no clock-in |
| `ON_TIME` / `LATE` | Clocked in before / after start + `graceMinutes` |
| `WORKING` / `ON_BREAK` | Open session, with or without an active break |
| `MISSING_CLOCK_OUT` | Open session past end + `missingClockOutMinutes` |
| `EARLY_DEPARTURE` | Clocked out before end − `earlyDepartureGraceMinutes` |
| `CLOCKED_OUT` | Finished inside the grace periods |
| `PENDING_CORRECTION` / `CORRECTED` | A pending or approved correction exists |
| `TIME_OFF` / `CANCELLED` | Approved leave or a cancelled shift |

Absence is never assumed at shift start, and a cancelled shift or approved leave
can never be counted absent. An approved swap moves the shift to the new owner,
so the previous owner has no shift to be absent for.

### Clock-in window

A clock-in is accepted from `startAt − earlyClockInMinutes` until `endAt`. The
window, grace, exception and absence values all come from `AttendancePolicy`;
none of them is hardcoded.
