import type { Metadata } from "next";
import Link from "next/link";

import { SwapStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { ManagerReplacementForm } from "@/components/ManagerReplacementForm";
import { ManagerTabs } from "@/components/ManagerTabs";
import { SwapReviewForm } from "@/components/SwapReviewForm";
import { AlertIcon, CheckIcon, SwapIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { DAY_SHORT, SWAP_EVENT_LABELS, SWAP_STATUSES, SWAP_TYPE_LABELS } from "@/lib/domain";
import {
  getManagerReplacementOptions,
  getManagerSwapQueue,
  type ManagerSwapFilters,
} from "@/lib/queries";
import type { ManagerSwapDetail, SwapEmployeeContext } from "@/lib/swap-service";
import {
  formatISODateLong,
  formatISODateMedium,
  formatISODateShort,
  formatShiftRange,
  formatTime,
  minutesToLabel,
} from "@/lib/time";

export const metadata: Metadata = { title: "Shift Swaps" };

function AvailabilityMini({ context, label }: { context: SwapEmployeeContext; label: string }) {
  return (
    <details className="availability-mini">
      <summary className="small strong">
        {label}: {context.name} · {context.timeZone}
      </summary>
      <div className="stack-sm" style={{ marginTop: 8 }}>
        <div>
          <p className="tiny faint strong">Weekly availability</p>
          <div className="tiny" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 4 }}>
            {DAY_SHORT.map((day, index) => {
              const row = context.weekly.find((item) => item.dayOfWeek === index);
              return (
                <span key={day}>
                  <strong>{day}</strong>{" "}
                  {!row || !row.isAvailable
                    ? "Unavailable"
                    : row.startMinute == null || row.endMinute == null
                      ? "All day"
                      : `${minutesToLabel(row.startMinute)} – ${minutesToLabel(row.endMinute)}`}
                </span>
              );
            })}
          </div>
        </div>
        {context.exceptions.length > 0 ? (
          <p className="tiny">
            <strong>Date changes:</strong>{" "}
            {context.exceptions
              .map((row) => `${formatISODateShort(row.date)} ${row.isAvailable ? "available" : "unavailable"}`)
              .join(" · ")}
          </p>
        ) : null}
        {context.timeOff.length > 0 ? (
          <p className="tiny">
            <strong>Approved leave:</strong>{" "}
            {context.timeOff.map((row) => `${row.typeName} ${row.startDate}–${row.endDate}`).join(" · ")}
          </p>
        ) : null}
        <div>
          <p className="tiny faint strong">Next shifts</p>
          {context.upcomingShifts.length === 0 ? (
            <p className="tiny">No upcoming shifts.</p>
          ) : (
            <ul className="tiny" style={{ margin: "2px 0 0 16px" }}>
              {context.upcomingShifts.slice(0, 4).map((row) => (
                <li key={row.id}>
                  {formatISODateMedium(row.businessDate)} ·{" "}
                  {formatShiftRange(row.startAt, row.endAt, row.timezone, row.businessDate)} · {row.locationName}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </details>
  );
}

function SwapCard({ request }: { request: ManagerSwapDetail }) {
  const conflicts = [...request.validation.offeredConflicts, ...request.validation.exchangeConflicts];
  const accepted = request.status === SWAP_STATUSES.ACCEPTED;
  const open = request.status === SWAP_STATUSES.PENDING || accepted;

  return (
    <article className="card">
      <div className="card-body stack-sm">
        <div className="row-between wrap" style={{ gap: 10 }}>
          <div>
            <div className="row wrap" style={{ gap: 8 }}>
              <h2 className="card-title" style={{ fontSize: 15 }}>
                {request.requester.name}
                {request.replacement ? ` → ${request.replacement.name}` : " → open offer"}
              </h2>
              <SwapStatusBadge status={request.status} />
              <span className="badge">{SWAP_TYPE_LABELS[request.requestType] ?? request.requestType}</span>
            </div>
            <p className="card-subtitle">
              Submitted {formatISODateMedium(request.createdAt.toISOString().slice(0, 10))}
              {request.reviewerName ? ` · reviewed by ${request.reviewerName}` : ""}
            </p>
          </div>
          <div className="tiny faint" style={{ textAlign: "right" }}>
            {request.validation.status === "PENDING_ACCEPTANCE"
              ? "Waiting for employee acceptance"
              : request.validation.status === "VALID"
                ? "Passes all checks"
                : `${conflicts.length} scheduling conflict${conflicts.length === 1 ? "" : "s"}`}
          </div>
        </div>

        <dl className="detail-list">
          <div className="detail-row">
            <dt>Offered shift</dt>
            <dd>
              {formatISODateLong(request.shift.businessDate)} ·{" "}
              {formatShiftRange(
                request.shift.startAt,
                request.shift.endAt,
                request.shift.timezone,
                request.shift.businessDate,
              )}
              <br />
              <span className="tiny faint">
                {request.shift.location.name}
                {request.shift.position ? ` · ${request.shift.position.name}` : ""} ·{" "}
                {request.shift.department?.name ?? "No department"}
              </span>
            </dd>
          </div>
          {request.exchangeShift ? (
            <div className="detail-row">
              <dt>Exchange shift</dt>
              <dd>
                {formatISODateLong(request.exchangeShift.businessDate)} ·{" "}
                {formatShiftRange(
                  request.exchangeShift.startAt,
                  request.exchangeShift.endAt,
                  request.exchangeShift.timezone,
                  request.exchangeShift.businessDate,
                )}
                <br />
                <span className="tiny faint">{request.exchangeShift.location.name}</span>
              </dd>
            </div>
          ) : null}
          <div className="detail-row">
            <dt>Replacement</dt>
            <dd>
              {request.replacement
                ? `${request.replacement.name} · ${request.replacement.positionName ?? "No position"}`
                : "No employee has accepted yet"}
            </dd>
          </div>
        </dl>

        {request.note ? <p className="list-text">&ldquo;{request.note}&rdquo;</p> : null}
        {request.reviewNote ? (
          <p className="list-text">
            <strong>Decision note:</strong> {request.reviewNote}
          </p>
        ) : null}

        {conflicts.length > 0 ? (
          <div className="alert alert-danger">
            <AlertIcon />
            <div>
              <p className="strong small">Scheduling validation failed</p>
              <ul className="small" style={{ margin: "4px 0 0 18px" }}>
                {conflicts.map((item, index) => (
                  <li key={`${item.code}-${index}`}>{item.message}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : request.validation.status === "VALID" ? (
          <div className="alert alert-success">
            <CheckIcon />
            <span>Availability, overlap, rest, hours, position and location checks pass.</span>
          </div>
        ) : null}

        <div className="row wrap" style={{ gap: 8 }}>
          <AvailabilityMini context={request.requesterContext} label="Requester" />
          {request.replacementContext ? (
            <AvailabilityMini context={request.replacementContext} label="Replacement" />
          ) : null}
        </div>

        {request.events.length > 0 ? (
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
        ) : null}

        {open ? (
          <SwapReviewForm
            requestId={request.id}
            employeeName={request.requester.name}
            invalid={request.validation.status === "INVALID"}
            canApprove={accepted}
          />
        ) : null}
        {accepted && request.validation.status === "PENDING_ACCEPTANCE" ? (
          <p className="tiny faint">The request must be accepted by a replacement employee before approval.</p>
        ) : null}
      </div>
    </article>
  );
}

const STATUS_TABS = [
  { key: "open", label: "Open" },
  { key: SWAP_STATUSES.PENDING, label: "Awaiting employee" },
  { key: SWAP_STATUSES.ACCEPTED, label: "Awaiting manager" },
  { key: SWAP_STATUSES.APPROVED, label: "Approved" },
  { key: SWAP_STATUSES.REJECTED, label: "Rejected" },
  { key: "all", label: "All" },
];

export default async function ManagerSwapsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireManager("/app/manage/swaps");
  const params = await searchParams;

  const filters: ManagerSwapFilters = {
    status: params.status ?? "open",
    locationId: params.locationId || undefined,
    departmentId: params.departmentId || undefined,
    employeeId: params.employeeId || undefined,
    from: params.from || undefined,
    to: params.to || undefined,
  };

  const [data, replacementShifts] = await Promise.all([
    getManagerSwapQueue(session, filters),
    getManagerReplacementOptions(session),
  ]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Shift swaps</h1>
          <p className="page-subtitle">
            {data.counts.pending} awaiting employee · {data.counts.accepted} awaiting manager ·{" "}
            {data.counts.approved} completed
          </p>
        </div>
        <Link href="/app/manage/availability" className="button button-secondary button-sm">
          Availability board
        </Link>
      </div>

      <ManagerTabs />

      <div className="tabs" role="tablist" aria-label="Swap status">
        {STATUS_TABS.map((tab) => (
          <Link
            key={tab.key}
            href={`/app/manage/swaps?status=${tab.key}`}
            className="tab"
            aria-current={(filters.status ?? "open") === tab.key ? "page" : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <form method="get" className="card">
        <div className="card-body">
          <input type="hidden" name="status" value={filters.status ?? "open"} />
          <div className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
            <div className="field" style={{ minWidth: 170 }}>
              <label htmlFor="swap-location">Location</label>
              <select id="swap-location" name="locationId" className="select" defaultValue={filters.locationId ?? ""}>
                <option value="">All locations</option>
                {data.options.locations.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 170 }}>
              <label htmlFor="swap-department">Department</label>
              <select
                id="swap-department"
                name="departmentId"
                className="select"
                defaultValue={filters.departmentId ?? ""}
              >
                <option value="">All departments</option>
                {data.options.departments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 180 }}>
              <label htmlFor="swap-employee">Employee</label>
              <select id="swap-employee" name="employeeId" className="select" defaultValue={filters.employeeId ?? ""}>
                <option value="">All employees</option>
                {data.options.employees.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.firstName} {row.lastName}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ minWidth: 140 }}>
              <label htmlFor="swap-from">Shift from</label>
              <input id="swap-from" name="from" type="date" className="input" defaultValue={filters.from ?? ""} />
            </div>
            <div className="field" style={{ minWidth: 140 }}>
              <label htmlFor="swap-to">Shift to</label>
              <input id="swap-to" name="to" type="date" className="input" defaultValue={filters.to ?? ""} />
            </div>
            <button type="submit" className="button button-sm">
              Apply filters
            </button>
            <Link href={`/app/manage/swaps?status=${filters.status ?? "open"}`} className="button button-secondary button-sm">
              Clear
            </Link>
          </div>
        </div>
      </form>

      <ManagerReplacementForm
        shifts={replacementShifts.map((shift) => ({
          id: shift.id,
          label: `${formatISODateMedium(shift.businessDate)} · ${formatTime(
            shift.startAt,
            shift.timezone,
          )}–${formatTime(shift.endAt, shift.timezone)} · ${shift.employee.firstName} ${
            shift.employee.lastName
          } · ${shift.location.name}${shift.position ? ` · ${shift.position.name}` : ""}`,
        }))}
      />

      {data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<SwapIcon />}
            title="No swap requests match"
            text="Try another status or clear the filters. New requests appear here as soon as employees create them."
          />
        </div>
      ) : (
        <div className="stack-sm">
          {data.items.map((request) => (
            <SwapCard key={request.id} request={request} />
          ))}
        </div>
      )}
    </div>
  );
}
