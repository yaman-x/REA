import type { Metadata } from "next";
import Link from "next/link";

import { TimesheetStatusBadge } from "@/components/Badges";
import { TimesheetReview } from "@/components/TimesheetReview";
import { ArrowLeftIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { getTimesheetDetail } from "@/lib/timesheet-service";
import {
  TIMESHEET_ACTION_LABELS,
  TIMESHEET_STATUS_LABELS,
  type RoundingRule,
  BREAK_DEDUCTION_RULE_LABELS,
  OVERNIGHT_RULE_LABELS,
  ROUNDING_RULE_LABELS,
} from "@/lib/timesheet";
import {
  businessDate,
  formatDateTime,
  formatDuration,
  formatISODateLong,
  formatISODateShort,
  formatTime,
} from "@/lib/time";

export const metadata: Metadata = { title: "Timesheet entry" };

type Snapshot = {
  name?: string;
  dailyThresholdMinutes?: number | null;
  weeklyThresholdMinutes?: number | null;
  multiplier?: number;
  roundingRule?: RoundingRule;
  graceMinutes?: number;
  breakDeductionRule?: string;
  overnightBusinessDateRule?: string;
};

export default async function TimesheetDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireManager();
  const { id } = await params;
  const { entry, attendance } = await getTimesheetDetail(session, id);

  const timezone = entry.employee.displayTimezone ?? session.organizationTimezone;
  const snapshot: Snapshot = entry.policySnapshot ? (JSON.parse(entry.policySnapshot) as Snapshot) : {};
  const verifiedTotal = entry.regularMinutes + entry.overtimeMinutes;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link href="/app/manage/timesheets" className="button button-ghost button-sm" style={{ marginBottom: 8 }}>
            <ArrowLeftIcon /> Timesheets
          </Link>
          <h1 className="page-title">
            {entry.employee.firstName} {entry.employee.lastName} · {formatISODateLong(entry.businessDate)}
          </h1>
          <p className="page-subtitle">
            {entry.employee.employeeCode} · {formatISODateShort(entry.payPeriod.startDate)} –{" "}
            {formatISODateShort(entry.payPeriod.endDate)} · calculated v{entry.calculationVersion}
          </p>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <TimesheetStatusBadge status={entry.status} />
          {entry.missingPunchFlag ? <span className="badge badge-danger">Missing clock-out</span> : null}
          {entry.longGapFlag ? <span className="badge badge-warning">Long gap</span> : null}
          {entry.employeeFlagNote ? <span className="badge badge-info">Employee flag</span> : null}
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Regular</p>
          <p className="stat-value">{formatDuration(entry.regularMinutes)}</p>
          <p className="stat-hint">{(entry.regularMinutes / 60).toFixed(2)} hours</p>
        </div>
        <div className="stat">
          <p className="stat-label">Overtime</p>
          <p className="stat-value">{formatDuration(entry.overtimeMinutes)}</p>
          <p className="stat-hint">×{snapshot.multiplier ?? 1.5} multiplier</p>
        </div>
        <div className="stat">
          <p className="stat-label">Break deducted</p>
          <p className="stat-value">{formatDuration(entry.breakMinutesDeducted)}</p>
          <p className="stat-hint">unpaid only</p>
        </div>
        <div className="stat">
          <p className="stat-label">Total counted</p>
          <p className="stat-value">{formatDuration(verifiedTotal)}</p>
          <p className="stat-hint">{TIMESHEET_STATUS_LABELS[entry.status] ?? entry.status}</p>
        </div>
      </div>

      {entry.employeeFlagNote ? (
        <p className="inline-alert">
          Employee flag ({entry.employeeFlaggedAt ? formatDateTime(entry.employeeFlaggedAt, timezone) : "unknown time"}):{" "}
          {entry.employeeFlagNote}
        </p>
      ) : null}
      {entry.rejectionReason ? (
        <p className="inline-alert">Rejection note: {entry.rejectionReason}</p>
      ) : null}
      {entry.missingPunchNote ? <p className="inline-alert">{entry.missingPunchNote}</p> : null}

      <TimesheetReview
        entryId={entry.id}
        status={entry.status}
        regularMinutes={entry.regularMinutes}
        overtimeMinutes={entry.overtimeMinutes}
        breakMinutesDeducted={entry.breakMinutesDeducted}
        missingPunchFlag={entry.missingPunchFlag}
        periodClosed={entry.payPeriod.status === "CLOSED"}
      />

      <section className="card" aria-labelledby="punches-heading">
        <div className="card-body stack">
          <div>
            <h2 className="card-title" id="punches-heading">
              Source punches
            </h2>
            <p className="card-subtitle">
              {attendance.length} attendance record{attendance.length === 1 ? "" : "s"} ·
              times shown in {timezone}
            </p>
          </div>

          {attendance.length === 0 ? (
            <p className="inline-note">No attendance records are linked to this entry.</p>
          ) : (
            <div className="stack-sm">
              {attendance.map((record) => {
                const paidBreak = record.breaks
                  .filter((row) => row.breakType?.paid)
                  .reduce((sum, row) => sum + (row.endedAt ? Math.round((row.endedAt.getTime() - row.startedAt.getTime()) / 60000) : 0), 0);
                const unpaidBreak = record.breaks
                  .filter((row) => !row.breakType?.paid)
                  .reduce((sum, row) => sum + (row.endedAt ? Math.round((row.endedAt.getTime() - row.startedAt.getTime()) / 60000) : 0), 0);
                return (
                  <div key={record.id} className="card" style={{ boxShadow: "none" }}>
                    <div className="card-body stack-sm">
                      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
                        <p className="card-title" style={{ fontSize: 15 }}>
                          {formatTime(record.clockInAt, timezone)} –{" "}
                          {record.clockOutAt ? formatTime(record.clockOutAt, timezone) : "still open"}
                        </p>
                        <span className="badge">
                          {businessDate(record.clockInAt, timezone) === businessDate(record.clockOutAt ?? record.clockInAt, timezone)
                            ? "Same day"
                            : "Overnight"}
                        </span>
                      </div>
                      <p className="card-subtitle">
                        Scheduled{" "}
                        {record.scheduledStartAt && record.scheduledEndAt
                          ? `${formatTime(record.scheduledStartAt, timezone)} – ${formatTime(record.scheduledEndAt, timezone)}`
                          : "not linked to a shift"}{" "}
                        · paid break {formatDuration(paidBreak)} · unpaid break {formatDuration(unpaidBreak)}
                      </p>
                      {record.breaks.length > 0 ? (
                        <div className="stack-sm">
                          {record.breaks.map((row) => (
                            <p key={row.id} className="tiny muted">
                              {row.breakType?.name ?? "Break"} ({row.breakType?.paid ? "paid" : "unpaid"}):{" "}
                              {formatTime(row.startedAt, timezone)} –{" "}
                              {row.endedAt ? formatTime(row.endedAt, timezone) : "open"}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="tiny muted">No explicit break records.</p>
                      )}
                      <p className="tiny muted">Attendance ID: {record.id}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="policy-used-heading">
        <div className="card-body stack">
          <div>
            <h2 className="card-title" id="policy-used-heading">
              Calculation
            </h2>
            <p className="card-subtitle">
              Version {entry.calculationVersion} · policy {snapshot.name ?? entry.policy?.name ?? "unknown"} ·
              calculated {formatDateTime(entry.calculatedAt, timezone)}
            </p>
          </div>
          <div className="grid grid-3">
            <div>
              <p className="stat-label">Daily threshold</p>
              <p className="tiny">
                {snapshot.dailyThresholdMinutes != null
                  ? formatDuration(snapshot.dailyThresholdMinutes)
                  : "none"}
              </p>
            </div>
            <div>
              <p className="stat-label">Weekly threshold</p>
              <p className="tiny">
                {snapshot.weeklyThresholdMinutes != null
                  ? formatDuration(snapshot.weeklyThresholdMinutes)
                  : "none"}
              </p>
            </div>
            <div>
              <p className="stat-label">Rounding</p>
              <p className="tiny">
                {ROUNDING_RULE_LABELS[snapshot.roundingRule ?? "NONE"]} · {snapshot.graceMinutes ?? 0} min grace
              </p>
            </div>
            <div>
              <p className="stat-label">Breaks</p>
              <p className="tiny">{BREAK_DEDUCTION_RULE_LABELS[snapshot.breakDeductionRule ?? "UNPAID_ONLY"]}</p>
            </div>
            <div>
              <p className="stat-label">Overnight rule</p>
              <p className="tiny">{OVERNIGHT_RULE_LABELS[snapshot.overnightBusinessDateRule ?? "START_DATE"]}</p>
            </div>
            <div>
              <p className="stat-label">Attendance sources</p>
              <p className="tiny">{entry.sourceAttendanceIds.length} record(s)</p>
            </div>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="audit-heading">
        <div className="card-body stack">
          <div>
            <h2 className="card-title" id="audit-heading">
              Audit log
            </h2>
            <p className="card-subtitle">Every calculation, correction and decision, newest first.</p>
          </div>
          {entry.audit.length === 0 ? (
            <p className="inline-note">No audit entries yet.</p>
          ) : (
            <div className="stack-sm">
              {entry.audit.map((row) => (
                <div key={row.id} className="stack-sm" style={{ borderBottom: "1px solid var(--border)", paddingBottom: 8 }}>
                  <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
                    <p className="card-title" style={{ fontSize: 13 }}>
                      {TIMESHEET_ACTION_LABELS[row.action] ?? row.action} · {row.actorName}
                    </p>
                    <p className="tiny muted">{formatDateTime(row.createdAt, timezone)}</p>
                  </div>
                  {row.fieldChanged ? (
                    <p className="tiny muted">
                      {row.fieldChanged}: {row.oldValue ?? "—"} → {row.newValue ?? "—"}
                    </p>
                  ) : row.oldValue || row.newValue ? (
                    <p className="tiny muted">
                      {row.oldValue ?? "—"} → {row.newValue ?? "—"}
                    </p>
                  ) : null}
                  {row.reason ? <p className="tiny">{row.reason}</p> : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
