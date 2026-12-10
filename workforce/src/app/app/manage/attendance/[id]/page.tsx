import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AttendanceCorrectionReview } from "@/components/AttendanceCorrectionReview";
import { AttendanceStatusBadge, CorrectionStatusBadge } from "@/components/Badges";
import { ArrowLeftIcon, ClockIcon, InfoIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import {
  getManagerAttendanceDetail,
} from "@/lib/attendance-service";
import {
  CORRECTION_EVENT_LABELS,
  CORRECTION_FIELD_LABELS,
  CORRECTION_REASON_LABELS,
} from "@/lib/domain";
import {
  formatDuration,
  formatISODateLong,
  formatISODateShort,
  formatTime,
} from "@/lib/time";

export const metadata: Metadata = { title: "Attendance record" };

export default async function ManagerAttendanceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireManager();
  const { id } = await params;

  let detail;
  try {
    detail = await getManagerAttendanceDetail(session, id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  const { record, metrics, status, exceptions, corrections } = detail;
  const timezone = record.timezone;
  const employee = record.employee;

  return (
    <div className="page">
      <Link href="/app/manage/attendance" className="row small strong" style={{ gap: 6, width: "fit-content" }}>
        <ArrowLeftIcon style={{ width: 16, height: 16 }} />
        Back to attendance
      </Link>

      <div className="page-head">
        <div>
          <h1 className="page-title">
            {employee.firstName} {employee.lastName}
          </h1>
          <p className="page-subtitle">
            {employee.employeeCode} · {employee.position?.name ?? "No position"} ·{" "}
            {employee.department?.name ?? "No department"} · {employee.primaryLocation?.name ?? "No location"}
          </p>
        </div>
        <AttendanceStatusBadge status={status} />
      </div>

      {exceptions.length > 0 ? (
        <div className="alert alert-warning">
          <InfoIcon />
          <div>
            <p className="strong small">Attendance exceptions</p>
            <ul className="small" style={{ margin: "4px 0 0 18px" }}>
              {exceptions.map((item) => (
                <li key={item.code}>{item.message}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Net working time</p>
          <p className="stat-value">{formatDuration(metrics.workedMinutes)}</p>
          <p className="stat-hint">{record.clockOutAt ? "completed session" : "session still open"}</p>
        </div>
        <div className="stat">
          <p className="stat-label">Elapsed</p>
          <p className="stat-value">{formatDuration(metrics.elapsedMinutes)}</p>
          <p className="stat-hint">clock-in to clock-out</p>
        </div>
        <div className="stat">
          <p className="stat-label">Unpaid break</p>
          <p className="stat-value">{formatDuration(metrics.unpaidBreakMinutes)}</p>
          <p className="stat-hint">{formatDuration(metrics.paidBreakMinutes)} paid break</p>
        </div>
        <div className="stat">
          <p className="stat-label">Difference vs schedule</p>
          <p className="stat-value">
            {metrics.differenceMinutes == null
              ? "—"
              : `${metrics.differenceMinutes < 0 ? "−" : "+"}${formatDuration(Math.abs(metrics.differenceMinutes))}`}
          </p>
          <p className="stat-hint">
            {metrics.scheduledMinutes == null ? "No schedule snapshot" : `${formatDuration(metrics.scheduledMinutes)} scheduled`}
          </p>
        </div>
      </div>

      <section className="card" aria-labelledby="session-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="session-heading">
              Session
            </h2>
            <p className="card-subtitle">{formatISODateLong(record.businessDate)} · {timezone}</p>
          </div>
        </div>
        <div className="card-body">
          <dl className="detail-list">
            <div className="detail-row">
              <dt>Scheduled</dt>
              <dd>
                {record.scheduledStartAt && record.scheduledEndAt
                  ? `${formatTime(record.scheduledStartAt, timezone)} – ${formatTime(record.scheduledEndAt, timezone)}`
                  : "No scheduled shift snapshot"}
              </dd>
            </div>
            <div className="detail-row">
              <dt>Clock in</dt>
              <dd>{formatTime(record.clockInAt, timezone)}</dd>
            </div>
            <div className="detail-row">
              <dt>Clock out</dt>
              <dd>{record.clockOutAt ? formatTime(record.clockOutAt, timezone) : "Not clocked out"}</dd>
            </div>
            <div className="detail-row">
              <dt>Source</dt>
              <dd>{record.source}</dd>
            </div>
            <div className="detail-row">
              <dt>Late arrival</dt>
              <dd>{metrics.lateMinutes > 0 ? `${metrics.lateMinutes} minutes` : "No"}</dd>
            </div>
            <div className="detail-row">
              <dt>Early departure</dt>
              <dd>{metrics.earlyDepartureMinutes > 0 ? `${metrics.earlyDepartureMinutes} minutes` : "No"}</dd>
            </div>
            {record.clockInNote || record.clockOutNote ? (
              <div className="detail-row">
                <dt>Notes</dt>
                <dd>
                  {record.clockInNote}
                  {record.clockInNote && record.clockOutNote ? " · " : ""}
                  {record.clockOutNote}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </section>

      <section className="card" aria-labelledby="breaks-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="breaks-heading">
              Breaks
            </h2>
            <p className="card-subtitle">Paid breaks stay in net working time; unpaid breaks are deducted</p>
          </div>
        </div>
        <div className="card-body">
          {record.breaks.length === 0 ? (
            <p className="small muted">No breaks recorded for this session.</p>
          ) : (
            <div className="list">
              {record.breaks.map((row) => (
                <div key={row.id} className="list-item">
                  <span className="list-icon" aria-hidden>
                    <ClockIcon />
                  </span>
                  <div className="list-body">
                    <p className="list-title">{row.breakType.name}</p>
                    <p className="list-text">
                      {formatTime(row.startedAt, timezone)} –{" "}
                      {row.endedAt ? formatTime(row.endedAt, timezone) : "not ended"}
                    </p>
                  </div>
                  <span className={`badge ${row.breakType.paid ? "badge-info" : ""}`}>
                    {row.breakType.paid ? "Paid" : "Unpaid"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="corrections-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="corrections-heading">
              Correction history
            </h2>
            <p className="card-subtitle">Original values stay on every request, even after approval</p>
          </div>
        </div>
        <div className="card-body">
          {corrections.length === 0 ? (
            <p className="small muted">No correction requests for this session.</p>
          ) : (
            <div className="stack-sm">
              {corrections.map((correction) => (
                <article key={correction.id} className="card">
                  <div className="card-body stack-sm">
                    <div className="row wrap" style={{ gap: 8 }}>
                      <p className="card-title" style={{ fontSize: 14 }}>
                        {CORRECTION_FIELD_LABELS[correction.field] ?? correction.field}
                      </p>
                      <CorrectionStatusBadge status={correction.status} />
                    </div>
                    <p className="list-text">
                      Original{" "}
                      {correction.originalValue
                        ? formatTime(correction.originalValue, timezone)
                        : "missing"} → proposed{" "}
                      {formatTime(correction.proposedValue, timezone)}
                    </p>
                    <p className="list-meta">
                      {CORRECTION_REASON_LABELS[correction.reason] ?? correction.reason}
                      {correction.explanation ? ` · ${correction.explanation}` : ""}
                    </p>
                    {correction.events.map((event) => (
                      <p key={event.id} className="tiny faint">
                        {CORRECTION_EVENT_LABELS[event.action] ?? event.action} · {event.actorName} ·{" "}
                        {formatISODateShort(event.createdAt.toISOString().slice(0, 10))}
                        {event.note ? ` · ${event.note}` : ""}
                      </p>
                    ))}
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
    </div>
  );
}
