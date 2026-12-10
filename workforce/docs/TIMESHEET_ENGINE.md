# Timesheet engine

Phase 13 derives timesheets from the attendance records built in Phase 12. It
does not store punches of its own, so clock-in/out has one source of truth.
The pure rules live in `src/lib/timesheet.ts` and are unit-tested in
`src/lib/timesheet.test.ts`. Database orchestration lives in
`src/lib/timesheet-service.ts`.

## Storage and timezone

- `AttendanceRecord.clockInAt` / `clockOutAt` and `AttendanceBreak.startedAt` /
  `endedAt` are absolute UTC instants (`timestamp(3)` in PostgreSQL).
- Business dates are `YYYY-MM-DD` strings in the employee's timezone
  (`displayTimezone`, then the primary location, then the organization zone).
- No calculation uses the server clock or the browser timezone. All conversions
  go through `Intl` with an explicit zone.
- DST is real elapsed time: a 23-hour spring-forward day yields at most 23
  hours of work and a 25-hour fall-back day can yield 25. The local calendar
  date still groups the shift. Both directions are tested.

## Business date

A shift is attributed to the local date it **started** on. The policy flag
`overnightBusinessDateRule` can be set to `END_DATE`, which attributes an
overnight shift to the date it ended. A same-day shift is unaffected by the
flag. The default is `START_DATE`.

## Rounding and grace

- `roundingRule`: `NONE`, `NEAREST_5`, `NEAREST_15`, `NEAREST_30`.
- Clock-in and clock-out are rounded **individually** to the nearest step.
  Half a step rounds up.
- `graceMinutes` (0–60): if a punch is within the grace of its scheduled time
  (inclusive), the punch snaps to the scheduled time instead of rounding. This
  applies to both punches.
- Boundary examples (tested): a 21:00 scheduled start with a 7-minute grace and
  a 21:07 punch keeps 21:00; a 21:08 punch becomes 21:15.
- With no scheduled shift (an imported punch), only the rounding step applies.

## Breaks

- Default rule `UNPAID_ONLY`: every completed unpaid break is subtracted. Paid
  breaks never reduce worked time.
- Multiple breaks per shift are summed.
- A break is clamped to the session window, so a break that spans clock-out
  cannot subtract more than the shift.
- An open break (no end) is ignored; its minutes are not guessed.
- `SCHEDULED` uses the shift's scheduled break length
  (`Shift.breakMinutes` snapshot). `NONE` deducts nothing.
- A shift with no break record deducts 0 under `UNPAID_ONLY`. This is deliberate
  and flagged in the assumptions.

## Overtime

- `dailyThresholdMinutes` and `weeklyThresholdMinutes` are both optional, but a
  policy must set at least one.
- Daily overtime = `max(0, worked − daily threshold)` for each business date.
- Weekly overtime = `max(0, week worked − weekly threshold)` for each
  Monday–Sunday week in the employee timezone.
- The engine takes the **larger** of the summed daily overtime and the weekly
  overtime (the "whichever gives more" convention).
- Daily overtime is assigned to the day that produced it. Any extra weekly
  overtime is allocated to the latest days first, capped by that day's regular
  minutes. The allocation is deterministic.
- The daily threshold comes from the policy in effect on that business date.
  The weekly threshold comes from the policy in effect on the week's final day.
  Each entry stores its policy id and a JSON snapshot of the rule values, so a
  mid-period policy change stays traceable.

## Pay periods and idempotency

- `PayPeriod` has an inclusive `startDate` and `endDate` (organization-local
  calendar dates) and a status of `OPEN` or `CLOSED`.
- Recalculation upserts on `(employeeId, payPeriodId, businessDate)` and records
  every source attendance id. Running it twice produces identical hours and no
  extra rows. Approved rows are skipped and reported as locked.
- Draft rows whose attendance disappeared are deleted. Reviewed rows are never
  deleted.
- A closed pay period blocks recalculation and edits until it is reopened.

## Missing and odd punches

- Clock-in without a clock-out: `MISSING_CLOCK_OUT`. Hours are 0, the entry is
  flagged, and approval is blocked until attendance is corrected.
- A punch with no scheduled shift: `ORPHANED_PUNCH`. Hours still count; the flag
  tells the manager the punch was imported or manual.
- Gap between two sessions on one business date larger than
  `gapThresholdMinutes`: `LONG_GAP`. It is a flag only.

## Status and locking

`DRAFT → PENDING_REVIEW → APPROVED`, with `REJECTED` routing back for
correction.

- Edits are allowed in `DRAFT`, `PENDING_REVIEW` and `REJECTED`, never in
  `APPROVED`. Every edit needs a reason and writes field, old value, new value
  and reason to `timesheet_audit_log`.
- Approval is blocked for a missing clock-out and for rejected entries.
- Reopening an approved entry needs a reason and is audited.
- Employees can flag a discrepancy. A flag never changes hours.
- Recalculation and edits store `calculation_version` (currently `1`).

## CSV export

Only `APPROVED` rows are exported. The exact column order is fixed in
`TIMESHEET_CSV_COLUMNS`:

| # | Column | Meaning |
| --- | --- | --- |
| 1 | `employee_code` | Organization employee code |
| 2 | `employee_name` | First and last name |
| 3 | `pay_period_start` | Inclusive start date |
| 4 | `pay_period_end` | Inclusive end date |
| 5 | `business_date` | Date the hours belong to |
| 6 | `regular_hours` | Decimal hours, 2 places |
| 7 | `overtime_hours` | Decimal hours, 2 places |
| 8 | `break_minutes_deducted` | Whole minutes |
| 9 | `total_hours` | Regular + overtime, 2 places |
| 10 | `status` | Always `APPROVED` |
| 11 | `policy_name` | From the entry snapshot |
| 12 | `calculation_version` | Engine version |
| 13 | `calculated_at` | ISO 8601 UTC |
| 14 | `approved_at` | ISO 8601 UTC |
| 15 | `approved_by` | Manager name |

The CSV is an hours hand-off. It is **not** a payroll file: no rates, taxes,
deductions or legal compliance are calculated.

## Assumptions to review

1. Overnight default is `START_DATE`; the flag exists but starts there.
2. Rounding is applied per punch, not to the daily total.
3. Weekly overtime uses the policy in effect on the week's final day; daily
   overtime uses each day's policy.
4. Weekly overtime is allocated to the latest days first.
5. Weeks are Monday–Sunday.
6. Under `UNPAID_ONLY`, a scheduled break with no recorded break entry deducts
   nothing. Choose `SCHEDULED` to deduct the planned break length instead.
7. `source_attendance_ids` is a PostgreSQL `text[]` on the entry, not a join
   table. It is still required and indexed by the query pattern.
8. Missing clock-out hours are 0 and the entry cannot be approved.
9. Pay period dates are calendar dates, not UTC instants.
10. This is a scheduling/hours tool. No UI or document claims legal payroll
    compliance.
