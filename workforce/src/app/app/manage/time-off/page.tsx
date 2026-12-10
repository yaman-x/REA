import type { Metadata } from "next";
import Link from "next/link";

import { TimeOffStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { ManagerTabs } from "@/components/ManagerTabs";
import { TimeOffReviewForm } from "@/components/TimeOffReviewForm";
import { UmbrellaIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { TIME_OFF_EVENT_LABELS, TIME_OFF_STATUSES } from "@/lib/domain";
import { getManagerTimeOffQueue } from "@/lib/queries";
import { formatISODateMedium, formatISODateShort, weekdayLong } from "@/lib/time";

export const metadata: Metadata = { title: "Time-off Queue" };

export default async function ManagerTimeOffPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const session = await requireManager("/app/manage/time-off");
  const params = await searchParams;
  const filter = params.filter === "all" ? "all" : "pending";
  const data = await getManagerTimeOffQueue(session, filter);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Time-off queue</h1>
          <p className="page-subtitle">
            {data.pendingCount} pending · {data.approvedUpcoming} upcoming approved · {data.rejectedCount} rejected
          </p>
        </div>
      </div>

      <ManagerTabs />

      <div className="tabs" role="tablist" aria-label="Request filter">
        <Link
          href="/app/manage/time-off"
          className="tab"
          aria-current={filter === "pending" ? "page" : undefined}
        >
          Pending ({data.pendingCount})
        </Link>
        <Link
          href="/app/manage/time-off?filter=all"
          className="tab"
          aria-current={filter === "all" ? "page" : undefined}
        >
          All requests
        </Link>
      </div>

      {data.requests.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<UmbrellaIcon />}
            title={filter === "pending" ? "No pending requests" : "No requests yet"}
            text={
              filter === "pending"
                ? "Every request has been reviewed. New submissions will appear here."
                : "Time-off requests from your team will appear here with their full history."
            }
          />
        </div>
      ) : (
        <div className="stack-sm">
          {data.requests.map((request) => (
            <article key={request.id} className="card">
              <div className="card-body">
                <div className="row-between wrap" style={{ gap: 10 }}>
                  <div>
                    <div className="row wrap" style={{ gap: 8 }}>
                      <h2 className="card-title" style={{ fontSize: 15 }}>
                        {request.employee.firstName} {request.employee.lastName}
                      </h2>
                      <TimeOffStatusBadge status={request.status} />
                    </div>
                    <p className="card-subtitle">
                      {request.employee.employeeCode} · {request.employee.position?.name ?? "No position"} ·{" "}
                      {request.employee.primaryLocation?.name ?? "No location"}
                    </p>
                  </div>
                  <span
                    className="badge"
                    style={{ background: `${request.type.color}1a`, color: request.type.color }}
                  >
                    {request.type.name}
                  </span>
                </div>

                <p className="list-text" style={{ marginTop: 10 }}>
                  {weekdayLong(request.startDate)}, {formatISODateMedium(request.startDate)}
                  {request.startDate !== request.endDate
                    ? ` – ${weekdayLong(request.endDate)}, ${formatISODateMedium(request.endDate)}`
                    : ""}
                </p>
                {request.note ? <p className="list-text">&ldquo;{request.note}&rdquo;</p> : null}
                <p className="list-meta">
                  Submitted {formatISODateShort(request.createdAt.toISOString().slice(0, 10))}
                  {request.reviewerName
                    ? ` · reviewed by ${request.reviewerName} on ${formatISODateShort(
                        (request.reviewedAt ?? request.updatedAt).toISOString().slice(0, 10),
                      )}`
                    : ""}
                </p>
                {request.reviewNote ? (
                  <p className="list-text" style={{ marginTop: 6 }}>
                    <strong>Review note:</strong> {request.reviewNote}
                  </p>
                ) : null}

                {request.events.length > 0 ? (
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
                ) : null}

                {request.status === TIME_OFF_STATUSES.PENDING ? (
                  <TimeOffReviewForm
                    requestId={request.id}
                    employeeName={`${request.employee.firstName} ${request.employee.lastName}`}
                    startDate={request.startDate}
                    endDate={request.endDate}
                  />
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
