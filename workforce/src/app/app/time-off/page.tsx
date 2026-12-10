import type { Metadata } from "next";

import { TimeOffStatusBadge } from "@/components/Badges";
import { CancelButton } from "@/components/CancelButton";
import { EmptyState } from "@/components/EmptyState";
import { AlertIcon, InfoIcon, UmbrellaIcon } from "@/components/icons";
import { TimeOffForm } from "@/components/TimeOffForm";
import { requireEmployee } from "@/lib/auth";
import { TIME_OFF_EVENT_LABELS, TIME_OFF_STATUSES } from "@/lib/domain";
import { getTimeOffData } from "@/lib/queries";
import { formatISODateMedium, formatISODateShort, weekdayLong } from "@/lib/time";

export const metadata: Metadata = { title: "Time Off" };

export default async function TimeOffPage() {
  const session = await requireEmployee("/app/time-off");
  const { types, requests, pending, upcomingApproved } = await getTimeOffData(session);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Time Off</h1>
          <p className="page-subtitle">Request time away and track your approvals.</p>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Pending</p>
          <p className="stat-value">{pending.length}</p>
          <p className="stat-hint">awaiting a decision</p>
        </div>
        <div className="stat">
          <p className="stat-label">Approved</p>
          <p className="stat-value">{upcomingApproved.length}</p>
          <p className="stat-hint">upcoming approved</p>
        </div>
        <div className="stat">
          <p className="stat-label">Total requests</p>
          <p className="stat-value">{requests.length}</p>
          <p className="stat-hint">last 100 shown</p>
        </div>
        <div className="stat">
          <p className="stat-label">Request types</p>
          <p className="stat-value">{types.length}</p>
          <p className="stat-hint">available to you</p>
        </div>
      </div>

      <section className="card" aria-labelledby="new-request">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="new-request">
              New time-off request
            </h2>
            <p className="card-subtitle">Dates are business dates in {session.timezone}</p>
          </div>
        </div>
        <div className="card-body">
          {types.length === 0 ? (
            <div className="alert alert-warning">
              <AlertIcon />
              <span>
                No time-off types have been configured for your organization. Ask your manager to add them before
                submitting a request.
              </span>
            </div>
          ) : (
            <TimeOffForm
              types={types.map((type) => ({ id: type.id, name: type.name, color: type.color }))}
              today={session.today}
            />
          )}
          <div className="alert alert-info" style={{ marginTop: 14 }}>
            <InfoIcon />
            <span>
              Submitting creates a pending request in your organization&apos;s approval queue. Approval decisions are
              made by your manager — this app never changes a request status on its own.
            </span>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="request-history">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="request-history">
              Request history
            </h2>
            <p className="card-subtitle">Newest first</p>
          </div>
        </div>
        <div className="card-body">
          {requests.length === 0 ? (
            <EmptyState
              icon={<UmbrellaIcon />}
              title="No requests yet"
              text="When you submit time off, its status and history will appear here."
            />
          ) : (
            <div className="list">
              {requests.map((request) => (
                <article key={request.id} className="list-item">
                  <span
                    className="list-icon"
                    style={{ background: `${request.type.color}1a`, color: request.type.color }}
                    aria-hidden
                  >
                    <UmbrellaIcon />
                  </span>
                  <div className="list-body">
                    <div className="row wrap" style={{ gap: 8 }}>
                      <p className="list-title">{request.type.name}</p>
                      <TimeOffStatusBadge status={request.status} />
                    </div>
                    <p className="list-text">
                      {weekdayLong(request.startDate)}, {formatISODateMedium(request.startDate)}
                      {request.startDate !== request.endDate
                        ? ` – ${weekdayLong(request.endDate)}, ${formatISODateMedium(request.endDate)}`
                        : ""}
                    </p>
                    {request.note ? <p className="list-text">&ldquo;{request.note}&rdquo;</p> : null}
                    <p className="list-meta">
                      Submitted {formatISODateShort(request.createdAt.toISOString().slice(0, 10))}
                      {request.reviewerName
                        ? ` · reviewed by ${request.reviewerName}`
                        : request.status === TIME_OFF_STATUSES.PENDING
                          ? " · awaiting manager review"
                          : ""}
                    </p>
                    {request.status === TIME_OFF_STATUSES.CANCELLED ? (
                      <p className="list-meta">Cancelled by you.</p>
                    ) : null}
                    {request.reviewNote ? (
                      <p className="list-text" style={{ marginTop: 6 }}>
                        <strong>Manager note:</strong> {request.reviewNote}
                      </p>
                    ) : null}
                    {request.events.length > 0 ? (
                      <details className="request-events">
                        <summary className="tiny faint">Request history ({request.events.length})</summary>
                        <div className="request-timeline">
                          {request.events.map((event) => (
                            <div key={event.id} className="request-timeline-item">
                              <span className="request-timeline-dot" aria-hidden />
                              <div>
                                <p className="small strong">{TIME_OFF_EVENT_LABELS[event.action] ?? event.action}</p>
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
                  </div>
                  {request.status === TIME_OFF_STATUSES.PENDING ? (
                    <CancelButton
                      url={`/api/time-off/${request.id}/cancel`}
                      confirmText={`Cancel your ${request.type.name.toLowerCase()} request for ${request.startDate}?`}
                    />
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
