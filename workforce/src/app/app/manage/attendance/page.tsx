import type { Metadata } from "next";
import Link from "next/link";

import { AttendanceAlertButton } from "@/components/AttendanceAlertButton";
import { AttendanceCorrectionReview } from "@/components/AttendanceCorrectionReview";
import { AttendancePolicyForm } from "@/components/AttendancePolicyForm";
import { AttendanceStatusBadge, CorrectionStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { ManagerTabs } from "@/components/ManagerTabs";
import { AlertIcon, CheckIcon, ClockIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  CORRECTION_EVENT_LABELS,
  CORRECTION_FIELD_LABELS,
  CORRECTION_REASON_LABELS,
} from "@/lib/domain";
import {
  defaultReportRange,
  getAttendanceReport,
  getManagerAttendanceBoard,
  getManagerCorrectionQueue,
} from "@/lib/attendance-service";
import {
  formatDuration,
  formatISODateMedium,
  formatISODateShort,
  formatShiftRange,
  formatTime,
  isISODate,
} from "@/lib/time";

export const metadata: Metadata = { title: "Attendance" };

const STATUS_TABS = [
  { key: "", label: "All" },
  { key: ATTENDANCE_STATUSES.WORKING, label: "Working" },
  { key: ATTENDANCE_STATUSES.ON_BREAK, label: "On break" },
  { key: ATTENDANCE_STATUSES.NOT_CLOCKED_IN, label: "Not clocked in" },
  { key: ATTENDANCE_STATUSES.LATE, label: "Late" },
  { key: ATTENDANCE_STATUSES.MISSING_CLOCK_OUT, label: "Missing clock-out" },
  { key: ATTENDANCE_STATUSES.ABSENT, label: "Absent" },
];

export default async function ManagerAttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireManager("/app/manage/attendance");
  const params = await searchParams;

  const date = params.date && isISODate(params.date) ? params.date : session.today;
  const filters = {
    date,
    locationId: params.locationId || undefined,
    departmentId: params.departmentId || undefined,
    employeeId: params.employeeId || undefined,
    positionId: params.positionId || undefined,
    status: params.status || undefined,
  };

  const fallbackRange = defaultReportRange(session.today);
  const from = params.from && isISODate(params.from) ? params.from : fallbackRange.from;
  const to = params.to && isISODate(params.to) ? params.to : fallbackRange.to;

  const [board, corrections, report] = await Promise.all([
    getManagerAttendanceBoard(session, filters),
    getManagerCorrectionQueue(session, params.corrections === "all" ? "all" : "PENDING"),
    getAttendanceReport(session, {
      from,
      to,
      locationId: filters.locationId,
      departmentId: filters.departmentId,
      employeeId: filters.employeeId,
    }),
  ]);

  const reportHref = `/api/manage/attendance/report?from=${from}&to=${to}${
    filters.locationId ? `&locationId=${filters.locationId}` : ""
  }${filters.departmentId ? `&departmentId=${filters.departmentId}` : ""}${
    filters.employeeId ? `&employeeId=${filters.employeeId}` : ""
  }&format=csv`;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-subtitle">
            Live attendance, exceptions and correction decisions for {session.organizationName}.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8, alignItems: "flex-start" }}>
          <AttendanceAlertButton />
          <a href={reportHref} className="button button-secondary button-sm">
            Export CSV
          </a>
        </div>
      </div>

      <ManagerTabs />

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Working now</p>
          <p className="stat-value">{board.summary.working}</p>
          <p className="stat-hint">{board.summary.onBreak} on break</p>
        </div>
        <div className="stat">
          <p className="stat-label">Not clocked in</p>
          <p className="stat-value">{board.summary.notClockedIn}</p>
          <p className="stat-hint">{board.summary.missedClockIn} missed clock-in</p>
        </div>
        <div className="stat">
          <p className="stat-label">Exceptions</p>
          <p className="stat-value">{board.summary.exceptions}</p>
          <p className="stat-hint">
            {board.summary.late} late · {board.summary.missingClockOut} missing clock-out
          </p>
        </div>
        <div className="stat">
          <p className="stat-label">Pending corrections</p>
          <p className="stat-value">{board.summary.pendingCorrections}</p>
          <p className="stat-hint">waiting for a decision</p>
        </div>
      </div>

      <form method="get" className="card">
        <div className="card-body">
          <div className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
            <div className="field" style={{ minWidth: 150 }}>
              <label htmlFor="attendance-date">Date</label>
              <input id="attendance-date" name="date" type="date" className="input" defaultValue={date} />
            </div>
            <div className="field" style={{ minWidth: 160 }}>
              <label htmlFor="attendance-location">Location</label>
              <select
                id="attendance-location"
                name="locationId"
                className="select"
                defaultValue={filters.locationId ?? ""}
              >
                <option value="">All locations</option>
                {board.options.locations.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 160 }}>
              <label htmlFor="attendance-department">Department</label>
              <select
                id="attendance-department"
                name="departmentId"
                className="select"
                defaultValue={filters.departmentId ?? ""}
              >
                <option value="">All departments</option>
                {board.options.departments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 160 }}>
              <label htmlFor="attendance-position">Position</label>
              <select
                id="attendance-position"
                name="positionId"
                className="select"
                defaultValue={filters.positionId ?? ""}
              >
                <option value="">All positions</option>
                {board.options.positions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 170 }}>
              <label htmlFor="attendance-employee">Employee</label>
              <select
                id="attendance-employee"
                name="employeeId"
                className="select"
                defaultValue={filters.employeeId ?? ""}
              >
                <option value="">All employees</option>
                {board.options.employees.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.firstName} {row.lastName}
                  </option>
                ))}
              </select>
            </div>
            <input type="hidden" name="status" value={filters.status ?? ""} />
            <button type="submit" className="button button-sm">
              Apply filters
            </button>
            <Link href="/app/manage/attendance" className="button button-secondary button-sm">
              Clear
            </Link>
          </div>
        </div>
      </form>

      <div className="tabs" role="tablist" aria-label="Attendance status">
        {STATUS_TABS.map((tab) => (
          <Link
            key={tab.key || "all"}
            href={`/app/manage/attendance?date=${date}${
              filters.locationId ? `&locationId=${filters.locationId}` : ""
            }${filters.departmentId ? `&departmentId=${filters.departmentId}` : ""}${
              filters.employeeId ? `&employeeId=${filters.employeeId}` : ""
            }${tab.key ? `&status=${tab.key}` : ""}`}
            className="tab"
            aria-current={(filters.status ?? "") === tab.key ? "page" : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <section className="card" aria-labelledby="live-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="live-heading">
              Live attendance · {formatISODateMedium(date)}
            </h2>
            <p className="card-subtitle">
              {board.summary.scheduled} scheduled · {board.summary.working} working ·{" "}
              {board.summary.completed} finished
            </p>
          </div>
          <span className="tiny faint">Server status at page load</span>
        </div>
        <div className="card-body">
          {board.rows.length === 0 ? (
            <EmptyState
              icon={<ClockIcon />}
              title="No attendance rows for this day"
              text="Choose another date or clear the filters. Published shifts appear here with their live attendance status."
            />
          ) : (
            <div className="list">
              {board.rows.map((row) => (
                <article key={row.key} className="list-item">
                  <span
                    className={`list-icon${
                      row.status === "LATE" ||
                      row.status === "ABSENT" ||
                      row.status === "MISSING_CLOCK_OUT" ||
                      row.status === "MISSED_CLOCK_IN"
                        ? " is-danger"
                        : row.status === "ON_BREAK" || row.status === "WORKING"
                          ? ""
                          : " is-warning"
                    }`}
                    aria-hidden
                  >
                    <ClockIcon />
                  </span>
                  <div className="list-body">
                    <div className="row wrap" style={{ gap: 8 }}>
                      <p className="list-title">{row.employee.name}</p>
                      <AttendanceStatusBadge status={row.status} />
                      {row.approvedTimeOff ? <span className="badge badge-info">Approved leave</span> : null}
                      {row.pendingCorrectionId ? <span className="badge badge-warning">Correction pending</span> : null}
                    </div>
                    <p className="list-text">
                      {row.shift
                        ? `${formatShiftRange(row.shift.startAt, row.shift.endAt, row.shift.timezone, row.shift.businessDate)} · ${row.shift.locationName}`
                        : "Imported session without a scheduled shift"}
                      {row.employee.positionName ? ` · ${row.employee.positionName}` : ""}
                      {row.employee.departmentName ? ` · ${row.employee.departmentName}` : ""}
                    </p>
                    <p className="list-meta">
                      {row.record
                        ? `In ${formatTime(row.record.clockInAt, row.employee.timeZone)}${
                            row.record.clockOutAt
                              ? ` · Out ${formatTime(row.record.clockOutAt, row.employee.timeZone)}`
                              : " · open"
                          }${
                            row.metrics
                              ? ` · ${formatDuration(row.metrics.workedMinutes)} net · ${row.metrics.unpaidBreakMinutes}m unpaid · ${row.metrics.paidBreakMinutes}m paid`
                              : ""
                          }`
                        : "No punches recorded"}
                      {` · ${row.breaks.length} break${row.breaks.length === 1 ? "" : "s"}`}
                    </p>
                    {row.exceptions.length > 0 ? (
                      <p className="tiny" style={{ color: "var(--warning)" }}>
                        {row.exceptions.map((item) => item.message).join(" ")}
                      </p>
                    ) : null}
                  </div>
                  <div className="shift-side">
                    {row.metrics?.scheduledMinutes ? (
                      <span className="tiny faint">
                        Scheduled {formatDuration(row.metrics.scheduledMinutes)}
                      </span>
                    ) : null}
                    {row.record ? (
                      <Link
                        href={`/app/manage/attendance/${row.record.id}`}
                        className="button button-ghost button-sm"
                      >
                        Open record
                      </Link>
                    ) : row.shift ? (
                      <span className="tiny faint">No session</span>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="corrections-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="corrections-heading">
              Correction requests
            </h2>
            <p className="card-subtitle">
              {corrections.counts.pending} pending · {corrections.counts.approved} approved ·{" "}
              {corrections.counts.rejected} rejected
            </p>
          </div>
          <Link
            href={`/app/manage/attendance?date=${date}&corrections=all`}
            className="button button-secondary button-sm"
          >
            {corrections.status === "all" ? "Show pending only" : "Show all"}
          </Link>
        </div>
        <div className="card-body">
          {corrections.rows.length === 0 ? (
            <EmptyState
              icon={<CheckIcon />}
              title="No correction requests"
              text="Employee requests to fix a missing or wrong punch appear here."
            />
          ) : (
            <div className="stack-sm">
              {corrections.rows.map((correction) => (
                <article key={correction.id} className="card">
                  <div className="card-body stack-sm">
                    <div className="row-between wrap" style={{ gap: 10 }}>
                      <div>
                        <div className="row wrap" style={{ gap: 8 }}>
                          <h3 className="card-title" style={{ fontSize: 14 }}>
                            {correction.employee.firstName} {correction.employee.lastName}
                          </h3>
                          <CorrectionStatusBadge status={correction.status} />
                        </div>
                        <p className="card-subtitle">
                          {CORRECTION_FIELD_LABELS[correction.field] ?? correction.field} ·{" "}
                          {formatISODateMedium(correction.attendance.businessDate)}
                        </p>
                      </div>
                      <span className="tiny faint">
                        {correction.employee.position?.name ?? "No position"} ·{" "}
                        {correction.employee.primaryLocation?.name ?? "No location"}
                      </span>
                    </div>

                    <dl className="detail-list">
                      <div className="detail-row">
                        <dt>Original value</dt>
                        <dd>
                          {correction.originalValue
                            ? formatTime(correction.originalValue, correction.attendance.timezone)
                            : "Missing punch"}
                        </dd>
                      </div>
                      <div className="detail-row">
                        <dt>Proposed value</dt>
                        <dd>{formatTime(correction.proposedValue, correction.attendance.timezone)}</dd>
                      </div>
                      <div className="detail-row">
                        <dt>Reason</dt>
                        <dd>{CORRECTION_REASON_LABELS[correction.reason] ?? correction.reason}</dd>
                      </div>
                      {correction.explanation ? (
                        <div className="detail-row">
                          <dt>Explanation</dt>
                          <dd>{correction.explanation}</dd>
                        </div>
                      ) : null}
                      {correction.decisionNote ? (
                        <div className="detail-row">
                          <dt>Decision note</dt>
                          <dd>{correction.decisionNote}</dd>
                        </div>
                      ) : null}
                    </dl>

                    {correction.events.length > 0 ? (
                      <details className="request-events">
                        <summary className="tiny strong">Audit history</summary>
                        <div className="request-timeline">
                          {correction.events.map((event) => (
                            <div key={event.id} className="request-timeline-item">
                              <span className="request-timeline-dot" aria-hidden />
                              <div>
                                <p className="tiny strong">
                                  {CORRECTION_EVENT_LABELS[event.action] ?? event.action}
                                </p>
                                <p className="tiny faint">
                                  {event.actorName} · {formatISODateShort(event.createdAt.toISOString().slice(0, 10))}
                                  {event.note ? ` · ${event.note}` : ""}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}

                    {correction.status === "PENDING" ? (
                      <AttendanceCorrectionReview correctionId={correction.id} />
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="report-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="report-heading">
              Attendance report
            </h2>
            <p className="card-subtitle">
              {formatISODateShort(from)} – {formatISODateShort(to)} · {report.totals.sessions} sessions ·{" "}
              {formatDuration(report.totals.workedMinutes)} recorded
            </p>
          </div>
          <a href={reportHref} className="button button-secondary button-sm">
            CSV
          </a>
        </div>
        <div className="card-body stack">
          <form method="get" className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
            <input type="hidden" name="date" value={date} />
            <div className="field" style={{ minWidth: 140 }}>
              <label htmlFor="report-from">From</label>
              <input id="report-from" name="from" type="date" className="input" defaultValue={from} />
            </div>
            <div className="field" style={{ minWidth: 140 }}>
              <label htmlFor="report-to">To</label>
              <input id="report-to" name="to" type="date" className="input" defaultValue={to} />
            </div>
            <button type="submit" className="button button-sm">
              Update report
            </button>
          </form>

          <div className="stat-grid">
            <div className="stat">
              <p className="stat-label">Recorded time</p>
              <p className="stat-value">{formatDuration(report.totals.workedMinutes)}</p>
              <p className="stat-hint">net of unpaid breaks</p>
            </div>
            <div className="stat">
              <p className="stat-label">Unpaid breaks</p>
              <p className="stat-value">{formatDuration(report.totals.unpaidBreakMinutes)}</p>
              <p className="stat-hint">{formatDuration(report.totals.paidBreakMinutes)} paid</p>
            </div>
            <div className="stat">
              <p className="stat-label">Late</p>
              <p className="stat-value">{report.totals.late}</p>
              <p className="stat-hint">{report.totals.early} early departures</p>
            </div>
            <div className="stat">
              <p className="stat-label">Absent</p>
              <p className="stat-value">{report.totals.absent}</p>
              <p className="stat-hint">after the configured window</p>
            </div>
          </div>

          {report.days.length === 0 ? (
            <p className="small muted">No scheduled shifts in this range.</p>
          ) : (
            <div className="list">
              {report.days.map((day) => (
                <div key={day.date} className="list-item">
                  <span className="list-icon" aria-hidden>
                    <ClockIcon />
                  </span>
                  <div className="list-body">
                    <p className="list-title">{formatISODateMedium(day.date)}</p>
                    <p className="list-text">
                      {day.sessions} of {day.scheduled} sessions · {formatDuration(day.workedMinutes)} recorded ·{" "}
                      {formatDuration(day.breakMinutes)} unpaid breaks
                    </p>
                    <p className="list-meta">
                      {day.late} late · {day.early} early · {day.absent} absent · {day.missedClockIn} missed
                      clock-in · {day.missingClockOut} missing clock-out
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <AttendancePolicyForm policy={board.policy} />

      <div className="alert">
        <AlertIcon />
        <span>
          Absence is only reported after the configured absence window. An employee with approved time off, a
          cancelled shift or a reassigned shift is never counted absent for that shift.
        </span>
      </div>
      <p className="tiny faint">
        Showing {board.rows.length} row{board.rows.length === 1 ? "" : "s"} on {date}.
        {board.summary.absent === 0 ? " No absence recorded for this day." : ""}
      </p>
    </div>
  );
}
