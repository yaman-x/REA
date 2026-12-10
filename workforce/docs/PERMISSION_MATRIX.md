# Permission Matrix — Workforce App

## Roles

| Role | In this build |
| --- | --- |
| `EMPLOYEE` | Full employee app; own records only |
| `MANAGER` | Employee app plus `/app/manage/**` and the manager APIs |
| `ADMIN` | Same manager tooling; administrative screens are out of scope |

`User.role` is read from the database session on the server. The client never
sends a role, employee ID or organization ID.

## Capability matrix

| Capability | Employee | Manager/Admin | Enforcement |
| --- | --- | --- | --- |
| Sign in / sign out | ✅ | ✅ | `/api/auth/*` |
| View own dashboard | ✅ | ✅ | `requireEmployee` + employee-scoped queries |
| View own published shifts | ✅ | ✅ | `publishedAt != null` + `schedule.status = PUBLISHED` |
| View another employee's shift | ❌ | Manager board only (dates/times, no manager notes) | Employee route filters `employeeId` → 404 |
| Read internal manager notes | ❌ | Not displayed anywhere in this build | `managerNotes` never selected for employee queries |
| View another employee's requests | ❌ | ✅ (own organization) | Manager query filters `organizationId` |
| Edit own contact details / display timezone | ✅ | ✅ | `PATCH /api/profile` allow-list |
| Change employment status, position, department, location, role, pay | ❌ | ❌ | Fields absent from every handler |
| Submit time off | ✅ | ✅ | `POST /api/time-off` |
| Cancel own pending time off | ✅ | ✅ | `POST /api/time-off/:id/cancel` |
| Cancel another employee's time off | ❌ | ❌ (review only) | Lookup scoped by `employeeId` → 404 |
| Approve / reject time off with a note | ❌ | ✅ | `POST /api/manage/time-off/:id/review`, org-scoped |
| Review own time-off request | ❌ | ❌ | `self_review` 409 |
| Request a shift swap for own shift | ✅ | ✅ | `POST /api/swaps`; ownership checked server-side |
| Request a swap for another employee's shift | ❌ | ❌ | Scoped lookup returns 404 |
| Claim an open give-away | ✅ (eligible employees) | ✅ | `POST /api/swaps/:id/respond`; full validation |
| Accept/decline a targeted swap | ✅ (target only) | — | Requires `replacementEmployeeId = caller` |
| Cancel own pending/accepted swap | ✅ | ✅ | `POST /api/swaps/:id/cancel` |
| Approve/reject a swap | ❌ | ✅ | `POST /api/manage/swaps/:id/review`, org-scoped |
| Assign a replacement directly | ❌ | ✅ | `POST /api/manage/swaps/replace`, org-scoped |
| Reassign a shift | ❌ | ✅ through swap approval only | Transactional, revision-checked update + history row |
| View another organization's swaps | ❌ | ❌ | Every manager query filters `organizationId`; foreign id → 404 |
| Edit own availability | ✅ | ✅ | `PUT /api/availability`, own rows only |
| Add/remove own availability exceptions | ✅ | ✅ | Exceptions scoped by `employeeId` |
| View organization-wide availability | ❌ | ✅ | `/app/manage/availability`, guarded by `requireManager` |
| Run an availability check / override | ❌ | ✅ | `POST /api/manage/shifts/:id/availability-check` |
| Change scheduling rules | ❌ | ✅ | `PATCH /api/manage/settings`, own organization only |
| Read organization announcements | ✅ | ✅ | Filtered to org + authorized locations |
| Read own notifications | ✅ | ✅ | `employeeId` filter |
| Mark another employee's notification read | ❌ | — | Scoped lookup → 404 |
| Clock in / out for own shift | ✅ | ✅ | `POST /api/attendance/clock-in|clock-out`; shift ownership checked |
| Clock in for another employee's shift | ❌ | ❌ | Shift lookup includes `employeeId = session` → 404 |
| Start/end own break | ✅ | ✅ | Open session resolved from the session employee |
| View own attendance history and metrics | ✅ | ✅ | `employeeId` + `organizationId` in every read |
| View another employee's attendance | ❌ | ✅ (own organization) | Manager endpoints filter `organizationId`; foreign ID → 404 |
| Submit a correction for own record | ✅ | ✅ | Record resolved with `{ id, employeeId, organizationId }` |
| Submit a correction for another employee's record | ❌ | ❌ | Same scoped lookup → 404 |
| Approve/reject attendance corrections | ❌ | ✅ | `POST /api/manage/attendance/corrections/:id/review`, org-scoped |
| Review own correction request | ❌ | ❌ | `self_review` 409 |
| Change attendance rules or verification mode | ❌ | ✅ | `PATCH /api/manage/attendance/policy` |
| Read live attendance, reports and CSV | ❌ | ✅ | `/app/manage/attendance`, `/api/manage/attendance*`, org-scoped |
| Read another organization's attendance | ❌ | ❌ | Every query filters `organizationId`; foreign ID → 404 |
| Verify a workplace location at clock-in | ✅ (own assigned locations) | ✅ | Server checks `EmployeeLocation` / primary location; client value never trusted; GPS is never requested |
| View own timesheets and totals | ✅ | ✅ | Employee id comes from the session |
| Flag a discrepancy on own timesheet | ✅ (flag only, never edits hours) | ✅ | Note required; foreign entry → 404; audit `FLAGGED`; manager notified |
| Read the manager timesheet queue or another employee's timesheet | ❌ | ✅ | Org-scoped; foreign or employee id → 403/404 |
| Correct, approve, reject, reopen a timesheet | ❌ | ✅ | Reason required for edits, rejections and reopenings; approved rows locked |
| Recalculate timesheets or close a pay period | ❌ | ✅ | Manager endpoint; closed periods block edits |
| Manage overtime policies | ❌ | ✅ | Org-scoped; every entry stores the policy snapshot it used |
| Export approved timesheets as CSV | ❌ | ✅ | Approved rows only; fixed column set |

## Cross-tenant isolation

- `getSession()` rejects a session whose employee organization differs from the
  user organization.
- Every employee read in `src/lib/queries.ts` includes `organizationId`.
- Every employee mutation resolves the target with
  `{ id, employeeId, organizationId }`.
- Manager reads and mutations resolve targets with `{ id, organizationId }`;
  another tenant's record returns 404.
- Scheduling rules are stored per organization and updated with the manager's
  `organizationId` from the session.
- No client-supplied employee, organization or location identifier is trusted.

## Verification

`scripts/smoke.mjs` asserts the security-critical rows against a live server:
anonymous redirect, 401 for anonymous mutations, employee redirected from
manager pages, 403 for employee calls to manager APIs, 404 for a foreign shift,
404 for a foreign time-off cancel/review, 404 for a foreign-tenant request, no
manager notes in employee HTML, no cross-tenant names in the manager board, and
rejected attempts to change restricted employment fields.
