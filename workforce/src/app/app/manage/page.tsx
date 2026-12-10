import type { Metadata } from "next";
import Link from "next/link";

import { ManagerTabs } from "@/components/ManagerTabs";
import { EmptyState } from "@/components/EmptyState";
import {
  AlertIcon,
  CalendarIcon,
  ChartIcon,
  CheckIcon,
  MapPinIcon,
  UmbrellaIcon,
} from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { AVAILABILITY_ENFORCEMENT_LABELS, AVAILABILITY_CHECK_STATUSES } from "@/lib/domain";
import { getManagerAvailabilityBoard, getManagerTimeOffQueue } from "@/lib/queries";
import { formatISODateShort, formatShiftRange } from "@/lib/time";

export const metadata: Metadata = { title: "Team & Approvals" };

export default async function ManagerOverviewPage() {
  const session = await requireManager("/app/manage");
  const [board, queue] = await Promise.all([
    getManagerAvailabilityBoard(session),
    getManagerTimeOffQueue(session, "pending"),
  ]);

  const topConflicts = board.conflicts.slice(0, 8);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Team &amp; approvals</h1>
          <p className="page-subtitle">
            Availability, leave decisions and staffing coverage for {session.organizationName}.
          </p>
        </div>
        <Link href="/app/manage/time-off" className="button button-sm">
          Review {queue.pendingCount} request{queue.pendingCount === 1 ? "" : "s"}
        </Link>
      </div>

      <ManagerTabs />

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">
            <UmbrellaIcon style={{ width: 14, height: 14 }} /> Pending time off
          </p>
          <p className="stat-value">{queue.pendingCount}</p>
          <p className="stat-hint">awaiting a decision</p>
        </div>
        <div className="stat">
          <p className="stat-label">
            <AlertIcon style={{ width: 14, height: 14 }} /> Availability conflicts
          </p>
          <p className="stat-value">{board.conflicts.length}</p>
          <p className="stat-hint">next 14 days</p>
        </div>
        <div className="stat">
          <p className="stat-label">
            <ChartIcon style={{ width: 14, height: 14 }} /> Staffing shortages
          </p>
          <p className="stat-value">{board.shortages.length}</p>
          <p className="stat-hint">below {board.policy.minimumStaffPerDay} per day</p>
        </div>
        <div className="stat">
          <p className="stat-label">Active employees</p>
          <p className="stat-value">{board.employees.length}</p>
          <p className="stat-hint">in your organization</p>
        </div>
      </div>

      <section className="card" aria-labelledby="conflicts-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="conflicts-heading">
              Availability conflicts
            </h2>
            <p className="card-subtitle">
              Published and draft shifts that disagree with availability or approved leave
            </p>
          </div>
          <Link href="/app/manage/availability" className="button button-secondary button-sm">
            Open board
          </Link>
        </div>
        <div className="card-body">
          {topConflicts.length === 0 ? (
            <EmptyState
              icon={<CheckIcon />}
              title="No availability conflicts"
              text="Every scheduled shift in the next two weeks matches the employee's availability."
            />
          ) : (
            <div className="list">
              {topConflicts.map((conflict) => (
                <div key={conflict.shiftId} className="list-item">
                  <span className="list-icon is-warning" aria-hidden>
                    <AlertIcon />
                  </span>
                  <div className="list-body">
                    <p className="list-title">{conflict.employeeName}</p>
                    <p className="list-text">
                      {formatISODateShort(conflict.businessDate)} ·{" "}
                      {formatShiftRange(
                        conflict.startAt,
                        conflict.endAt,
                        conflict.timezone,
                        conflict.businessDate,
                      )}
                      {conflict.locationName ? ` · ${conflict.locationName}` : ""}
                    </p>
                    <p className="list-meta">{conflict.conflicts.map((reason) => reason.message).join(" ")}</p>
                  </div>
                  <span className="badge badge-danger">Conflict</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="shortages-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="shortages-heading">
              Staffing shortages
            </h2>
            <p className="card-subtitle">Published headcount below the configured minimum</p>
          </div>
        </div>
        <div className="card-body">
          {board.shortages.length === 0 ? (
            <p className="small muted">Every published day meets the minimum headcount.</p>
          ) : (
            <div className="list">
              {board.shortages.slice(0, 8).map((shortage) => (
                <div key={`${shortage.locationId}:${shortage.date}`} className="list-item">
                  <span className="list-icon is-danger" aria-hidden>
                    <MapPinIcon />
                  </span>
                  <div className="list-body">
                    <p className="list-title">
                      {shortage.locationName} · {formatISODateShort(shortage.date)}
                    </p>
                    <p className="list-text">
                      {shortage.scheduled} scheduled of {shortage.minimum} required
                    </p>
                  </div>
                  <span className="badge badge-warning">
                    {shortage.minimum - shortage.scheduled} short
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="rules-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="rules-heading">
              Rules in force
            </h2>
            <p className="card-subtitle">The scheduler applies these rules to every assignment</p>
          </div>
          <Link href="/app/manage/settings" className="button button-secondary button-sm">
            Edit rules
          </Link>
        </div>
        <div className="card-body">
          <div className="stack-sm">
            <div className="row-between" style={{ fontSize: 13 }}>
              <span className="strong">Availability enforcement</span>
              <span className="muted">
                {AVAILABILITY_ENFORCEMENT_LABELS[board.policy.availabilityEnforcement] ??
                  board.policy.availabilityEnforcement}
              </span>
            </div>
            <div className="row-between" style={{ fontSize: 13 }}>
              <span className="strong">Manager overrides</span>
              <span className="muted">
                {board.policy.allowOverride ? "Allowed" : "Blocked"}
                {board.policy.allowOverride && board.policy.requireOverrideNote ? " · note required" : ""}
              </span>
            </div>
            <div className="row-between" style={{ fontSize: 13 }}>
              <span className="strong">Approved time off</span>
              <span className="muted">
                {board.policy.timeOffBlocksAssignment ? "Blocks assignments" : "Does not block assignments"}
              </span>
            </div>
            <div className="row-between" style={{ fontSize: 13 }}>
              <span className="strong">Shift check status</span>
              <span className="muted">
                {board.employees.reduce(
                  (total, employee) =>
                    total +
                    employee.shifts.filter((shift) => shift.status === AVAILABILITY_CHECK_STATUSES.OK).length,
                  0,
                )}{" "}
                clean shifts
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="row wrap" style={{ gap: 8 }}>
        <Link href="/app/manage/availability" className="button button-secondary button-sm">
          <CalendarIcon style={{ width: 15, height: 15 }} /> Employee availability
        </Link>
        <Link href="/app/manage/time-off" className="button button-secondary button-sm">
          <UmbrellaIcon style={{ width: 15, height: 15 }} /> Time-off queue
        </Link>
      </div>
    </div>
  );
}
