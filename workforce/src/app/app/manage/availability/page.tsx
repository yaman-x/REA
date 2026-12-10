import type { Metadata } from "next";
import Link from "next/link";

import { AvailabilityStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { ManagerTabs } from "@/components/ManagerTabs";
import { ShiftAvailabilityActions } from "@/components/ShiftAvailabilityActions";
import { AlertIcon, ChartIcon, InfoIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { AVAILABILITY_ENFORCEMENT_LABELS, DAY_SHORT, WEEKDAY_ORDER } from "@/lib/domain";
import { getManagerAvailabilityBoard } from "@/lib/queries";
import {
  formatISODateShort,
  formatShiftRange,
  minutesToLabel,
  weekdayLong,
} from "@/lib/time";

export const metadata: Metadata = { title: "Team Availability" };

export default async function ManagerAvailabilityPage() {
  const session = await requireManager("/app/manage/availability");
  const board = await getManagerAvailabilityBoard(session);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Employee availability</h1>
          <p className="page-subtitle">
            Weekly patterns, dated changes and conflicts for the next two weeks · {formatISODateShort(board.today)} –{" "}
            {formatISODateShort(board.horizonEnd)}
          </p>
        </div>
      </div>

      <ManagerTabs />

      <div className="alert alert-info">
        <InfoIcon />
        <span>
          Enforcement: <strong>{AVAILABILITY_ENFORCEMENT_LABELS[board.policy.availabilityEnforcement]}</strong>.{" "}
          {board.policy.allowOverride
            ? board.policy.requireOverrideNote
              ? "A conflicting shift needs a written override note."
              : "Managers can override a conflict without a note."
            : "Overrides are disabled for this organization."}{" "}
          Times are shown in each employee&apos;s display time zone.
        </span>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Employees</p>
          <p className="stat-value">{board.employees.length}</p>
          <p className="stat-hint">active records</p>
        </div>
        <div className="stat">
          <p className="stat-label">Conflicts</p>
          <p className="stat-value">{board.conflicts.length}</p>
          <p className="stat-hint">shifts in the next 14 days</p>
        </div>
        <div className="stat">
          <p className="stat-label">Understaffed days</p>
          <p className="stat-value">{board.shortages.length}</p>
          <p className="stat-hint">below {board.policy.minimumStaffPerDay}</p>
        </div>
        <div className="stat">
          <p className="stat-label">
            <ChartIcon style={{ width: 14, height: 14 }} /> Checked shifts
          </p>
          <p className="stat-value">
            {board.employees.reduce((total, employee) => total + employee.shifts.length, 0)}
          </p>
          <p className="stat-hint">available to validate</p>
        </div>
      </div>

      {board.employees.length === 0 ? (
        <div className="card">
          <EmptyState title="No employees" text="Employee records in your organization will appear here." />
        </div>
      ) : (
        <div className="stack-sm">
          {board.employees.map((employee) => (
            <details
              key={employee.id}
              className="card manager-employee"
              open={employee.conflictCount > 0}
            >
              <summary className="manager-employee-summary">
                <span className="list-icon" style={{ background: `${employee.positionColor ?? "#6366f1"}1a`, color: employee.positionColor ?? "#6366f1" }} aria-hidden>
                  {employee.name.charAt(0)}
                </span>
                <span className="list-body">
                  <span className="list-title" style={{ display: "block" }}>
                    {employee.name}
                  </span>
                  <span className="list-meta" style={{ display: "block" }}>
                    {employee.positionName ?? "No position"} · {employee.locationName ?? "No location"} ·{" "}
                    {employee.employeeCode} · {employee.timezone}
                  </span>
                </span>
                {employee.conflictCount > 0 ? (
                  <span className="badge badge-danger">
                    {employee.conflictCount} conflict{employee.conflictCount === 1 ? "" : "s"}
                  </span>
                ) : (
                  <span className="badge badge-success">Clear</span>
                )}
              </summary>

              <div className="manager-employee-body">
                <div>
                  <p className="card-title" style={{ fontSize: 13 }}>
                    Recurring weekly availability
                  </p>
                  <div className="chip-row" style={{ marginTop: 8 }}>
                    {WEEKDAY_ORDER.map((dayOfWeek) => {
                      const row = employee.weekly.find((entry) => entry.dayOfWeek === dayOfWeek);
                      const available = row?.isAvailable ?? true;
                      return (
                        <span
                          key={dayOfWeek}
                          className="chip"
                          style={
                            available
                              ? undefined
                              : { background: "var(--surface-muted)", color: "var(--text-faint)" }
                          }
                        >
                          <strong>{DAY_SHORT[dayOfWeek]}</strong>{" "}
                          {available
                            ? row
                              ? `${minutesToLabel(row.startMinute)} – ${minutesToLabel(row.endMinute)}`
                              : "All day"
                            : "Off"}
                        </span>
                      );
                    })}
                  </div>
                  {employee.weekly.length === 0 ? (
                    <p className="tiny faint" style={{ marginTop: 6 }}>
                      No weekly pattern saved — treated as available all day.
                    </p>
                  ) : null}
                </div>

                <div className="manager-grid">
                  <div>
                    <p className="card-title" style={{ fontSize: 13 }}>
                      Dated changes
                    </p>
                    {employee.exceptions.length === 0 ? (
                      <p className="small faint" style={{ marginTop: 6 }}>
                        None in the future.
                      </p>
                    ) : (
                      <div className="stack-sm" style={{ marginTop: 8 }}>
                        {employee.exceptions.map((exception) => (
                          <div key={exception.id} className="row-between" style={{ fontSize: 12.5 }}>
                            <span>
                              {formatISODateShort(exception.date)}{" "}
                              <span className="faint">({weekdayLong(exception.date)})</span>
                            </span>
                            <span className={exception.isAvailable ? "muted" : "strong"}>
                              {exception.isAvailable
                                ? exception.startMinute !== null && exception.endMinute !== null
                                  ? `${minutesToLabel(exception.startMinute)} – ${minutesToLabel(exception.endMinute)}`
                                  : "Available all day"
                                : "Not available"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="card-title" style={{ fontSize: 13 }}>
                      Approved time off
                    </p>
                    {employee.timeOff.length === 0 ? (
                      <p className="small faint" style={{ marginTop: 6 }}>
                        No upcoming approved leave.
                      </p>
                    ) : (
                      <div className="stack-sm" style={{ marginTop: 8 }}>
                        {employee.timeOff.map((request) => (
                          <div key={`${request.startDate}:${request.endDate}`} className="row-between" style={{ fontSize: 12.5 }}>
                            <span>
                              {formatISODateShort(request.startDate)}
                              {request.startDate === request.endDate ? "" : ` – ${formatISODateShort(request.endDate)}`}
                            </span>
                            <span className="badge badge-success">{request.typeName}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <p className="card-title" style={{ fontSize: 13 }}>
                    Upcoming shifts
                  </p>
                  {employee.shifts.length === 0 ? (
                    <p className="small faint" style={{ marginTop: 6 }}>
                      No scheduled shifts in the next two weeks.
                    </p>
                  ) : (
                    <div className="list" style={{ marginTop: 4 }}>
                      {employee.shifts.map((shift) => (
                        <div key={shift.shiftId} className="list-item" style={{ flexWrap: "wrap" }}>
                          <span
                            className={`list-icon ${
                              shift.status === "CONFLICT" ? "is-danger" : shift.status === "OVERRIDDEN" ? "is-warning" : "is-success"
                            }`}
                            aria-hidden
                          >
                            {shift.status === "CONFLICT" ? <AlertIcon /> : <ChartIcon />}
                          </span>
                          <div className="list-body">
                            <div className="row wrap" style={{ gap: 8 }}>
                              <p className="list-title">{formatISODateShort(shift.businessDate)}</p>
                              <AvailabilityStatusBadge status={shift.status} />
                            </div>
                            <p className="list-text">
                              {formatShiftRange(shift.startAt, shift.endAt, employee.timezone, shift.businessDate)}
                              {shift.locationName ? ` · ${shift.locationName}` : ""}
                            </p>
                            {shift.conflicts.length > 0 ? (
                              <p className="list-meta">{shift.conflicts.map((reason) => reason.message).join(" ")}</p>
                            ) : null}
                            {shift.overrideNote ? (
                              <p className="list-meta">Override: &ldquo;{shift.overrideNote}&rdquo;</p>
                            ) : null}
                            {shift.status !== "OK" ? <ShiftAvailabilityActions shiftId={shift.shiftId} /> : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </details>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Staffing shortages</h2>
            <p className="card-subtitle">Published headcount below {board.policy.minimumStaffPerDay} per location per day</p>
          </div>
          <Link href="/app/manage/settings" className="button button-secondary button-sm">
            Change minimum
          </Link>
        </div>
        <div className="card-body">
          {board.shortages.length === 0 ? (
            <p className="small muted">Every published day meets the minimum headcount.</p>
          ) : (
            <div className="list">
              {board.shortages.map((shortage) => (
                <div key={`${shortage.locationId}:${shortage.date}`} className="list-item">
                  <div className="list-body">
                    <p className="list-title">
                      {shortage.locationName} · {formatISODateShort(shortage.date)}
                    </p>
                    <p className="list-text">
                      {shortage.scheduled} scheduled · minimum {shortage.minimum}
                    </p>
                  </div>
                  <span className="badge badge-warning">{shortage.minimum - shortage.scheduled} short</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
