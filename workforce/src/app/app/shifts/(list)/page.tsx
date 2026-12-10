import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/EmptyState";
import { ShiftCard } from "@/components/ShiftCard";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { getShiftHistory, type ShiftHistoryScope } from "@/lib/queries";
import { compareISODate, formatDuration, formatISODateMedium, isISODate, paidMinutes } from "@/lib/time";

export const metadata: Metadata = { title: "My Shifts" };

const SCOPES: { key: ShiftHistoryScope; label: string }[] = [
  { key: "upcoming", label: "Upcoming" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All shifts" },
];

const PER_PAGE = 12;

function buildHref(scope: ShiftHistoryScope, from: string, to: string, page: number) {
  const query = new URLSearchParams();
  query.set("scope", scope);
  if (from) query.set("from", from);
  if (to) query.set("to", to);
  if (page > 1) query.set("page", String(page));
  return `/app/shifts?${query.toString()}`;
}

export default async function ShiftsPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; from?: string; to?: string; page?: string }>;
}) {
  const session = await requireEmployee("/app/shifts");
  const params = await searchParams;

  const scope = (SCOPES.find((entry) => entry.key === params.scope)?.key ?? "upcoming") as ShiftHistoryScope;
  const from = isISODate(params.from) ? params.from : "";
  const to = isISODate(params.to) ? params.to : "";
  const requestedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 200) : 1;

  const activeFrom = from && to && compareISODate(from, to) > 0 ? to : from;
  const activeTo = from && to && compareISODate(from, to) > 0 ? from : to;

  const history = await getShiftHistory(session, {
    scope,
    from: activeFrom || undefined,
    to: activeTo || undefined,
    page,
    perPage: PER_PAGE,
  });

  const totalMinutes = history.rows
    .filter((shift) => shift.status === "SCHEDULED")
    .reduce((total, shift) => total + paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes), 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">My Shifts</h1>
          <p className="page-subtitle">
            {history.total} {scope === "all" ? "shift" : scope} record{history.total === 1 ? "" : "s"}
            {activeFrom || activeTo
              ? ` · ${formatISODateMedium(activeFrom || activeTo)} – ${formatISODateMedium(activeTo || activeFrom)}`
              : ""}
          </p>
        </div>
        <Link href="/app/schedule" className="button button-secondary button-sm">
          Open schedule
        </Link>
      </div>

      <div className="tabs" role="tablist" aria-label="Shift status filter">
        {SCOPES.map((entry) => (
          <Link
            key={entry.key}
            href={buildHref(entry.key, activeFrom, activeTo, 1)}
            className="tab"
            aria-current={entry.key === scope ? "page" : undefined}
          >
            {entry.label}
          </Link>
        ))}
      </div>

      <form method="get" action="/app/shifts" className="card">
        <div className="card-body">
          <input type="hidden" name="scope" value={scope} />
          <div className="form-grid">
            <div className="field">
              <label htmlFor="from">From date</label>
              <input id="from" name="from" type="date" className="input" defaultValue={activeFrom} />
            </div>
            <div className="field">
              <label htmlFor="to">To date</label>
              <input id="to" name="to" type="date" className="input" defaultValue={activeTo} />
            </div>
          </div>
          <div className="row wrap" style={{ marginTop: 12, gap: 8 }}>
            <button type="submit" className="button button-sm">
              Apply filter
            </button>
            <Link href={buildHref(scope, "", "", 1)} className="button button-ghost button-sm">
              Clear dates
            </Link>
          </div>
        </div>
      </form>

      {history.rows.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<CalendarIcon />}
            title={
              scope === "cancelled"
                ? "No cancelled shifts"
                : scope === "completed"
                  ? "No completed shifts yet"
                  : activeFrom || activeTo
                    ? "No shifts in this range"
                    : "No upcoming shifts"
            }
            text={
              scope === "completed"
                ? "Once you have worked a shift it moves here with its recorded hours."
                : activeFrom || activeTo
                  ? "Try widening the date range or clearing the filter."
                  : "Published shifts in the future will appear here."
            }
            action={activeFrom || activeTo ? { href: buildHref(scope, "", "", 1), label: "Clear filter" } : undefined}
          />
        </div>
      ) : (
        <>
          <div className="stack-sm">
            {history.rows.map((shift) => (
              <ShiftCard
                key={shift.id}
                shift={shift}
                now={session.now}
                href={`/app/shifts/${shift.id}`}
                showDate
              />
            ))}
          </div>

          <div className="card">
            <div className="card-body">
              <div className="row-between wrap">
                <span className="row small muted" style={{ gap: 6 }}>
                  <ClockIcon style={{ width: 15, height: 15 }} />
                  {formatDuration(totalMinutes)} paid on this page
                </span>
                <span className="tiny faint">
                  Showing {(history.page - 1) * PER_PAGE + 1}–
                  {Math.min(history.page * PER_PAGE, history.total)} of {history.total}
                </span>
              </div>

              {history.pageCount > 1 ? (
                <div className="pagination">
                  {history.page > 1 ? (
                    <Link
                      href={buildHref(scope, activeFrom, activeTo, history.page - 1)}
                      className="button button-secondary button-sm"
                    >
                      <ChevronLeftIcon /> Newer
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span className="tiny faint">
                    Page {history.page} of {history.pageCount}
                  </span>
                  {history.page < history.pageCount ? (
                    <Link
                      href={buildHref(scope, activeFrom, activeTo, history.page + 1)}
                      className="button button-secondary button-sm"
                    >
                      Older <ChevronRightIcon />
                    </Link>
                  ) : (
                    <span />
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
