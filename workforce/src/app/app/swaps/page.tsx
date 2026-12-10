import type { Metadata } from "next";
import Link from "next/link";

import { SwapStatusBadge } from "@/components/Badges";
import { CancelButton } from "@/components/CancelButton";
import { EmptyState } from "@/components/EmptyState";
import { SwapResponseButtons } from "@/components/SwapResponseButtons";
import { CalendarIcon, InfoIcon, SwapIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { CANCELLABLE_SWAP, SWAP_EVENT_LABELS, SWAP_STATUSES, SWAP_TYPE_LABELS } from "@/lib/domain";
import { getSwapData } from "@/lib/queries";
import type { SwapRequestDetail } from "@/lib/swap-service";
import {
  formatDuration,
  formatISODateLong,
  formatISODateMedium,
  formatISODateShort,
  formatShiftRange,
  formatTime,
  paidMinutes,
} from "@/lib/time";

export const metadata: Metadata = { title: "Shift Swaps" };

function ShiftLine({ shift, label }: { shift: SwapRequestDetail["shift"]; label: string }) {
  return (
    <div className="detail-row">
      <dt>{label}</dt>
      <dd>
        {formatISODateLong(shift.businessDate)} ·{" "}
        {formatShiftRange(shift.startAt, shift.endAt, shift.timezone, shift.businessDate)}
        <br />
        <span className="tiny faint">
          {shift.location.name}
          {shift.position ? ` · ${shift.position.name}` : ""}
          {shift.department ? ` · ${shift.department.name}` : ""} ·{" "}
          {formatDuration(paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes))} paid
        </span>
      </dd>
    </div>
  );
}

function RequestTimeline({ request }: { request: SwapRequestDetail }) {
  if (request.events.length === 0) return null;
  return (
    <div className="request-timeline">
      {request.events.map((event) => (
        <div key={event.id} className="request-timeline-item">
          <span className="request-timeline-dot" aria-hidden />
          <div>
            <p className="small strong">{SWAP_EVENT_LABELS[event.action] ?? event.action}</p>
            <p className="tiny faint">
              {event.actorName} · {formatISODateShort(event.createdAt.toISOString().slice(0, 10))}
              {event.note ? ` · ${event.note}` : ""}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function RequestCard({
  request,
  side,
}: {
  request: SwapRequestDetail;
  side: "sent" | "received" | "available" | "history";
}) {
  const isDirect = request.requestType === "DIRECT_EXCHANGE";
  return (
    <article className="card">
      <div className="card-body stack-sm">
        <div className="row-between wrap" style={{ gap: 10 }}>
          <div>
            <div className="row wrap" style={{ gap: 8 }}>
              <h3 className="card-title" style={{ fontSize: 15 }}>
                {SWAP_TYPE_LABELS[request.requestType] ?? request.requestType}
              </h3>
              <SwapStatusBadge status={request.status} />
            </div>
            <p className="card-subtitle">
              {request.requester.name}
              {request.replacement ? ` → ${request.replacement.name}` : " → open to eligible colleagues"}
            </p>
          </div>
          <p className="tiny faint">Submitted {formatISODateMedium(request.createdAt.toISOString().slice(0, 10))}</p>
        </div>

        <dl className="detail-list">
          <ShiftLine shift={request.shift} label={side === "sent" ? "Your shift" : "Offered shift"} />
          {isDirect && request.exchangeShift ? (
            <ShiftLine
              shift={request.exchangeShift}
              label={side === "sent" ? "Requested in return" : "Their shift in return"}
            />
          ) : null}
          {request.reviewerName ? (
            <div className="detail-row">
              <dt>Decision</dt>
              <dd>
                {request.reviewerName}
                {request.reviewedAt
                  ? ` · ${formatISODateShort(request.reviewedAt.toISOString().slice(0, 10))}`
                  : ""}
                {request.reviewNote ? <span className="tiny faint"> · {request.reviewNote}</span> : null}
              </dd>
            </div>
          ) : null}
        </dl>

        {request.note ? <p className="list-text">&ldquo;{request.note}&rdquo;</p> : null}

        {request.status === SWAP_STATUSES.PENDING && request.replacement ? (
          <p className="tiny faint">
            Waiting for {request.replacement.name} to accept. The manager can review it after that.
          </p>
        ) : null}
        {request.status === SWAP_STATUSES.ACCEPTED ? (
          <p className="tiny faint">Accepted. Waiting for a manager decision. The schedule has not changed yet.</p>
        ) : null}
        {request.status === SWAP_STATUSES.APPROVED ? (
          <p className="tiny faint">
            Completed. The shift assignment changed and both employees were notified.
          </p>
        ) : null}

        <RequestTimeline request={request} />

        {side === "received" && request.status === SWAP_STATUSES.PENDING ? (
          <SwapResponseButtons id={request.id} mode="received" />
        ) : null}
        {side === "available" ? <SwapResponseButtons id={request.id} mode="open" /> : null}
        {side === "sent" && CANCELLABLE_SWAP.has(request.status) ? (
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <CancelButton
              url={`/api/swaps/${request.id}/cancel`}
              label="Withdraw request"
              confirmText="Withdraw this swap request?"
            />
          </div>
        ) : null}
      </div>
    </article>
  );
}

export default async function SwapsPage() {
  const session = await requireEmployee("/app/swaps");
  const data = await getSwapData(session);

  const history = [
    ...data.completed,
    ...data.rejected,
    ...data.cancelled,
  ].filter(
    (row, index, all) => all.findIndex((other) => other.id === row.id) === index,
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Shift Swaps</h1>
          <p className="page-subtitle">Offer a shift, exchange with a colleague, and track every approval step.</p>
        </div>
        <Link href="/app/schedule" className="button button-secondary button-sm">
          My schedule
        </Link>
      </div>

      <div className="alert alert-info">
        <InfoIcon />
        <span>
          Accepting a swap only starts the approval. A manager rechecks availability, overlap, rest, hours, position
          and location. The schedule changes only when the manager approves.
        </span>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Requests for you</p>
          <p className="stat-value">{data.counts.received}</p>
          <p className="stat-hint">waiting for your answer</p>
        </div>
        <div className="stat">
          <p className="stat-label">Open offers</p>
          <p className="stat-value">{data.counts.available}</p>
          <p className="stat-hint">shifts you can claim</p>
        </div>
        <div className="stat">
          <p className="stat-label">Open requests</p>
          <p className="stat-value">{data.counts.open}</p>
          <p className="stat-hint">yours, in progress</p>
        </div>
        <div className="stat">
          <p className="stat-label">Completed swaps</p>
          <p className="stat-value">{data.counts.completed}</p>
          <p className="stat-hint">reassigned by a manager</p>
        </div>
      </div>

      <section aria-labelledby="received-heading" className="stack-sm">
        <div className="page-head">
          <div>
            <h2 className="card-title" id="received-heading">
              Requests received
            </h2>
            <p className="card-subtitle">Colleagues asking you to take or exchange a shift</p>
          </div>
        </div>
        {data.received.filter((row) => row.status === SWAP_STATUSES.PENDING).length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<SwapIcon />}
              title="No requests waiting for you"
              text="When a colleague asks you to cover or exchange a shift, it appears here."
            />
          </div>
        ) : (
          data.received
            .filter((row) => row.status === SWAP_STATUSES.PENDING)
            .map((request) => (
              <RequestCard key={request.id} request={request} side="received" />
            ))
        )}
      </section>

      <section aria-labelledby="available-heading" className="stack-sm">
        <div className="page-head">
          <div>
            <h2 className="card-title" id="available-heading">
              Available shifts
            </h2>
            <p className="card-subtitle">Open offers at your authorized locations</p>
          </div>
        </div>
        {data.available.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<CalendarIcon />}
              title="No open offers right now"
              text="Open give-aways from your colleagues will appear here when they are published and eligible for you."
            />
          </div>
        ) : (
          data.available.map((request) => (
            <RequestCard key={request.id} request={request} side="available" />
          ))
        )}
      </section>

      <section aria-labelledby="mine-heading" className="stack-sm">
        <div className="page-head">
          <div>
            <h2 className="card-title" id="mine-heading">
              My swap requests
            </h2>
            <p className="card-subtitle">Requests you created, newest first</p>
          </div>
        </div>
        {data.sent.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<SwapIcon />}
              title="You have not requested a swap"
              text="Choose an upcoming shift below to offer it to a colleague or post an open give-away."
            />
          </div>
        ) : (
          data.sent.map((request) => (
            <RequestCard key={request.id} request={request} side="sent" />
          ))
        )}
      </section>

      <section aria-labelledby="history-heading" className="stack-sm">
        <div className="page-head">
          <div>
            <h2 className="card-title" id="history-heading">
              Completed, rejected and cancelled
            </h2>
            <p className="card-subtitle">Full swap history, including manager notes</p>
          </div>
        </div>
        {history.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<SwapIcon />}
              title="No finished swaps"
              text="Finished requests stay here with their decision note and audit trail."
            />
          </div>
        ) : (
          history.map((request) => (
            <RequestCard key={request.id} request={request} side="history" />
          ))
        )}
      </section>

      <section aria-labelledby="offer-heading" className="stack-sm">
        <div className="page-head">
          <div>
            <h2 className="card-title" id="offer-heading">
              Offer one of your shifts
            </h2>
            <p className="card-subtitle">Published, upcoming shifts with no open request</p>
          </div>
        </div>
        {data.myUpcoming.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<CalendarIcon />}
              title="No shift can be offered"
              text="A shift must be upcoming, published, scheduled and free of another open swap request."
            />
          </div>
        ) : (
          <div className="stack-sm">
            {data.myUpcoming.map((shift) => (
              <div key={shift.id} className="card">
                <div className="card-body row-between wrap" style={{ gap: 10 }}>
                  <div>
                    <p className="strong small">
                      {formatISODateLong(shift.businessDate)} ·{" "}
                      {formatTime(shift.startAt, shift.timezone)} to {formatTime(shift.endAt, shift.timezone)}
                    </p>
                    <p className="tiny faint">
                      {shift.location.name}
                      {shift.position ? ` · ${shift.position.name}` : ""} ·{" "}
                      {formatDuration(paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes))} paid
                    </p>
                  </div>
                  <Link href={`/app/swaps/new?shiftId=${shift.id}`} className="button button-sm">
                    <SwapIcon style={{ width: 15, height: 15 }} /> Request shift swap
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
