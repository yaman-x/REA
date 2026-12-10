import type { Metadata } from "next";

import { AttendanceClock } from "@/components/AttendanceClock";
import { AttendanceCorrectionForm } from "@/components/AttendanceCorrectionForm";
import { AttendanceStatusBadge, CorrectionStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { AlertIcon, ClockIcon, InfoIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import {
  ATTENDANCE_STATUS_LABELS,
  CORRECTION_EVENT_LABELS,
  CORRECTION_FIELD_LABELS,
  CORRECTION_REASON_LABELS,
} from "@/lib/domain";
import { getAttendancePolicy, getEmployeeAttendancePageData } from "@/lib/attendance-service";
import {
  formatDuration,
  formatISODateLong,
  formatISODateShort,
  formatTime,
} from "@/lib/time";

export const metadata: Metadata = { title: "Attendance" };

export default async function AttendancePage() {
  const session = await requireEmployee("/app/attendance");
  const data = await getEmployeeAttendancePageData(session);
  // Ensure the policy row exists for first-run organizations.
  await getAttendancePolicy(session.employee.organizationId);

  const locations = Array.from(
    new Map(
      [
        ...session.employee.locations.map((row) => row.location),
        ...(session.employee.primaryLocation ? [session.employee.primaryLocation] : []),
      ].map((row) => [row.id, { id: row.id, name: row.name }]),
    ).values(),
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-subtitle">Clock in, take breaks and review your recorded time</p>
        </div>
      </div>

      <AttendanceClock
        open={
          data.openRecord && data.openMetrics && data.openStatus
            ? {
                attendanceId: data.openRecord.id,
                clockInLabel: formatTime(data.openRecord.clockInAt, data.openRecord.timezone),
                workedLabel: formatDuration(data.openMetrics.workedMinutes),
                statusLabel: ATTENDANCE_STATUS_LABELS[data.openStatus] ?? data.openStatus,
                activeBreak: (() => {
                  const active = data.openRecord.breaks.find((row) => row.endedAt == null);
                  return active
                    ? {
                        id: active.id,
                        name: active.breakType.name,
                        startedLabel: formatTime(active.startedAt, data.openRecord.timezone),
                      }
                    : null;
                })(),
              }
            : null
        }
        shifts={data.clockable.map((shift) => ({
          id: shift.id,
          label: `${formatISODateShort(shift.businessDate)} · ${formatTime(shift.startAt, shift.timezone)}–${formatTime(
            shift.endAt,
            shift.timezone,
          )} · ${shift.location.name}${shift.position ? ` · ${shift.position.name}` : ""}`,
        }))}
        breakTypes={data.breakTypes.map((row) => ({ id: row.id, name: row.name, paid: row.paid }))}
        verificationMode={data.policy.verificationMode}
        locations={locations}
      />

      {data.breakTypes.length === 0 ? (
        <div className="alert alert-warning">
          <AlertIcon />
          <span>No break types are configured for your organization yet. Ask your manager to add one.</span>
        </div>
      ) : null}

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">
            <ClockIcon style={{ width: 13, height: 13 }} /> Sessions
          </p>
          <p className="stat-value">{data.summary.sessions}</p>
          <p className="stat-hint">completed, last 30 days</p>
        </div>
        <div className="stat">
          <p className="stat-label">Recorded hours</p>
          <p className="stat-value">{formatDuration(data.summary.workedMinutes)}</p>
          <p className="stat-hint">net of unpaid breaks</p>
        </div>
        <div className="stat">
          <p className="stat-label">Late arrivals</p>
          <p className="stat-value">{data.summary.late}</p>
          <p className="stat-hint">last 30 days</p>
        </div>
        <div className="stat">
          <p className="stat-label">Early departures</p>
          <p className="stat-value">{data.summary.early}</p>
          <p className="stat-hint">last 30 days</p>
        </div>
      </div>

      {data.pendingCorrections.length > 0 ? (
        <div className="alert alert-info">
          <InfoIcon />
          <span>
            {data.pendingCorrections.length} correction request
            {data.pendingCorrections.length === 1 ? "" : "s"} waiting for a manager decision.
          </span>
        </div>
      ) : null}

      <div className="alert alert-info">
        <InfoIcon />
        <span>
          All times and working totals are calculated on the server. A break counts as unpaid unless your
          organization configured a paid break type.
        </span>
      </div>

      <section className="card" aria-labelledby="history-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="history-heading">
              My attendance history
            </h2>
            <p className="card-subtitle">Last 90 days of recorded sessions</p>
          </div>
        </div>
        <div className="card-body">
          {data.history.length === 0 ? (
            <EmptyState
              icon={<ClockIcon />}
              title="No attendance sessions yet"
              text="Clock in for a published shift and your session will appear here."
            />
          ) : (
            <div className="list">
              {data.history.map((row) => {
                const record = row.record;
                return (
                  <article key={record.id} className="list-item">
                    <span className={`list-icon${record.clockOutAt ? "" : " is-warning"}`} aria-hidden>
                      <ClockIcon />
                    </span>
                    <div className="list-body">
                      <div className="row wrap" style={{ gap: 8 }}>
                        <p className="list-title">{formatISODateLong(record.businessDate)}</p>
                        <AttendanceStatusBadge status={row.status} />
                      </div>
                      <p className="list-text">
                        In {formatTime(record.clockInAt, record.timezone)}
                        {record.clockOutAt ? ` · Out ${formatTime(record.clockOutAt, record.timezone)}` : " · still open"}
                        {record.shift
                          ? ` · scheduled ${formatTime(record.shift.startAt, record.timezone)}–${formatTime(
                              record.shift.endAt,
                              record.timezone,
                            )}`
                          : ""}
                      </p>
                      <p className="list-meta">
                        {record.shift?.location.name ?? record.location?.name ?? "No location"} ·
                        {" "}
                        {record.breaks.length} break{record.breaks.length === 1 ? "" : "s"}
                        {row.metrics.unpaidBreakMinutes > 0 ? ` · ${row.metrics.unpaidBreakMinutes}m unpaid` : ""}
                        {row.metrics.paidBreakMinutes > 0 ? ` · ${row.metrics.paidBreakMinutes}m paid` : ""}
                        {row.metrics.lateMinutes > 0 ? ` · ${row.metrics.lateMinutes}m late` : ""}
                        {row.metrics.earlyDepartureMinutes > 0
                          ? ` · ${row.metrics.earlyDepartureMinutes}m early`
                          : ""}
                      </p>
                      {row.exceptions.length > 0 ? (
                        <p className="tiny" style={{ color: "var(--warning)" }}>
                          {row.exceptions.map((item) => item.message).join(" ")}
                        </p>
                      ) : null}
                    </div>
                    <div className="shift-side">
                      <span className="shift-hours">
                        {record.clockOutAt ? formatDuration(row.metrics.workedMinutes) : "—"}
                      </span>
                      {record.corrections.some((item) => item.status === "PENDING") ? (
                        <span className="badge badge-warning">Under review</span>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <AttendanceCorrectionForm
        records={data.history.slice(0, 20).map((row) => ({
          id: row.record.id,
          label: `${formatISODateShort(row.record.businessDate)} · in ${formatTime(
            row.record.clockInAt,
            row.record.timezone,
          )}${row.record.clockOutAt ? ` · out ${formatTime(row.record.clockOutAt, row.record.timezone)}` : ""}`,
          timezone: row.record.timezone,
          clockInISO: row.record.clockInAt.toISOString(),
          clockOutISO: row.record.clockOutAt ? row.record.clockOutAt.toISOString() : null,
          breaks: row.record.breaks.map((item) => ({
            id: item.id,
            label: `${item.breakType.name} · ${formatTime(item.startedAt, row.record.timezone)}${
              item.endedAt ? `–${formatTime(item.endedAt, row.record.timezone)}` : " · open"
            }`,
            startISO: item.startedAt.toISOString(),
            endISO: item.endedAt ? item.endedAt.toISOString() : null,
          })),
        }))}
        breakTypes={data.breakTypes.map((row) => ({ id: row.id, name: row.name, paid: row.paid }))}
      />

      <section className="card" aria-labelledby="corrections-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="corrections-heading">
              Correction requests
            </h2>
            <p className="card-subtitle">Your requests and the manager decision</p>
          </div>
        </div>
        <div className="card-body">
          {data.corrections.length === 0 ? (
            <p className="small muted">You have not submitted any correction requests.</p>
          ) : (
            <div className="list">
              {data.corrections.map((correction) => (
                <article key={correction.id} className="list-item">
                  <span className="list-icon" aria-hidden>
                    <ClockIcon />
                  </span>
                  <div className="list-body">
                    <div className="row wrap" style={{ gap: 8 }}>
                      <p className="list-title">{CORRECTION_FIELD_LABELS[correction.field] ?? correction.field}</p>
                      <CorrectionStatusBadge status={correction.status} />
                    </div>
                    <p className="list-text">
                      {formatISODateShort(correction.attendance.businessDate)} · proposed{" "}
                      {formatTime(correction.proposedValue, correction.attendance.timezone)}
                      {correction.originalValue
                        ? ` (was ${formatTime(correction.originalValue, correction.attendance.timezone)})`
                        : " (was missing)"}
                    </p>
                    <p className="list-meta">
                      {CORRECTION_REASON_LABELS[correction.reason] ?? correction.reason}
                      {correction.decisionNote ? ` · Manager: ${correction.decisionNote}` : ""}
                    </p>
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
                                  {event.actorName} · {formatTime(event.createdAt, correction.attendance.timezone)}
                                  {event.note ? ` · ${event.note}` : ""}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
