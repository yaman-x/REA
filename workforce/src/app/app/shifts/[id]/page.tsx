import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { ShiftStatusBadge } from "@/components/Badges";
import { ArrowLeftIcon, InfoIcon, MapPinIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { shiftLifecycle } from "@/lib/domain";
import { getShiftById } from "@/lib/queries";
import {
  formatDuration,
  formatISODateLong,
  formatISODateMedium,
  formatShiftRange,
  formatTime,
  paidMinutes,
} from "@/lib/time";

const loadShift = cache((session: Awaited<ReturnType<typeof requireEmployee>>, id: string) =>
  getShiftById(session, id),
);

/**
 * Resolve the shift before the page starts streaming. This is what turns an
 * unauthorized or unknown shift into a real 404 instead of a 200 shell.
 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const session = await requireEmployee();
  const { id } = await params;
  const shift = await loadShift(session, id);
  if (!shift) notFound();
  return { title: `Shift · ${formatISODateMedium(shift.businessDate)}` };
}

export default async function ShiftDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireEmployee();
  const { id } = await params;
  const shift = await loadShift(session, id);

  if (!shift) notFound();

  const lifecycle = shiftLifecycle(shift, session.now);
  const minutes = paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes);
  const displayTimezone = session.employee.displayTimezone;

  return (
    <div className="page">
      <Link href="/app/schedule" className="row small strong" style={{ gap: 6, width: "fit-content" }}>
        <ArrowLeftIcon style={{ width: 16, height: 16 }} />
        Back to schedule
      </Link>

      <div className="card">
        <div className="card-body stack">
          <div className="row-between wrap">
            <div>
              <p className="tiny faint strong" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>
                {formatISODateMedium(shift.businessDate)}
              </p>
              <h1 style={{ fontSize: 24, fontWeight: 750, letterSpacing: "-0.02em", marginTop: 2 }}>
                {formatShiftRange(shift.startAt, shift.endAt, shift.timezone, shift.businessDate)}
              </h1>
              <p className="small muted" style={{ marginTop: 2 }}>
                {formatISODateLong(shift.businessDate)}
              </p>
            </div>
            <ShiftStatusBadge lifecycle={lifecycle} />
          </div>

          {shift.status === "CANCELLED" ? (
            <div className="alert alert-danger">
              <InfoIcon />
              <span>
                This shift was cancelled by your manager. You are not required to work it. Speak to your manager if
                you were not expecting this change.
              </span>
            </div>
          ) : null}

          <dl className="detail-list">
            <div className="detail-row">
              <dt>Start</dt>
              <dd>{formatTime(shift.startAt, shift.timezone)}</dd>
            </div>
            <div className="detail-row">
              <dt>End</dt>
              <dd>{formatTime(shift.endAt, shift.timezone)}</dd>
            </div>
            <div className="detail-row">
              <dt>Paid hours</dt>
              <dd>
                {formatDuration(minutes)}
                {shift.breakMinutes > 0 ? ` · ${shift.breakMinutes} min unpaid break` : " · no unpaid break"}
              </dd>
            </div>
            <div className="detail-row">
              <dt>Location</dt>
              <dd>
                {shift.location.name}
                {shift.location.address ? (
                  <span className="tiny muted" style={{ display: "block", fontWeight: 500 }}>
                    <MapPinIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {shift.location.address}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="detail-row">
              <dt>Department</dt>
              <dd>{shift.department?.name ?? "—"}</dd>
            </div>
            <div className="detail-row">
              <dt>Position</dt>
              <dd>{shift.position?.name ?? "—"}</dd>
            </div>
            <div className="detail-row">
              <dt>Time zone</dt>
              <dd>{shift.timezone}</dd>
            </div>
            <div className="detail-row">
              <dt>Schedule published</dt>
              <dd>{shift.publishedAt ? formatISODateMedium(shift.publishedAt.toISOString().slice(0, 10)) : "—"}</dd>
            </div>
            {shift.employeeNote ? (
              <div className="detail-row">
                <dt>Your note</dt>
                <dd>{shift.employeeNote}</dd>
              </div>
            ) : null}
          </dl>

          {displayTimezone && displayTimezone !== shift.timezone ? (
            <div className="alert alert-info">
              <InfoIcon />
              <span>
                Times on this page are shown in the location&apos;s time zone ({shift.timezone}). Your display time
                zone is {displayTimezone}; your published times are the same instants.
              </span>
            </div>
          ) : null}

          <div className="alert">
            <InfoIcon />
            <span>
              Internal manager notes are not shown in the employee app. Contact your manager if you need more detail
              about this shift.
            </span>
          </div>

          <div className="row wrap" style={{ gap: 8 }}>
            <Link
              href={`/app/schedule?view=week&date=${shift.businessDate}`}
              className="button button-secondary button-sm"
            >
              Week of {formatISODateMedium(shift.businessDate)}
            </Link>
            {lifecycle === "upcoming" ? (
              <Link href={`/app/swaps/new?shiftId=${shift.id}`} className="button button-ghost button-sm">
                Request a swap
              </Link>
            ) : null}
            {lifecycle === "completed" || lifecycle === "in_progress" ? (
              <Link href="/app/attendance" className="button button-ghost button-sm">
                {lifecycle === "in_progress" ? "Clock in / take a break" : "View attendance"}
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
