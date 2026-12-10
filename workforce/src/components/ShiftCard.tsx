import Link from "next/link";
import type { CSSProperties } from "react";

import { ShiftStatusBadge } from "@/components/Badges";
import { BriefcaseIcon, ClockIcon, MapPinIcon } from "@/components/icons";
import { shiftLifecycle } from "@/lib/domain";
import type { ShiftRecord } from "@/lib/queries";
import { formatDuration, formatShiftRange, formatTime, paidMinutes } from "@/lib/time";

export function ShiftCard({
  shift,
  now,
  href,
  showDate = false,
  compact = false,
}: {
  shift: ShiftRecord;
  now: Date;
  href?: string;
  showDate?: boolean;
  compact?: boolean;
}) {
  const lifecycle = shiftLifecycle(shift, now);
  const minutes = paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes);
  const endsNextDay = formatShiftRange(shift.startAt, shift.endAt, shift.timezone, shift.businessDate).includes(
    "+1 day",
  );

  const color = shift.position?.color ?? "var(--primary)";
  const style = { "--shift-color": color } as CSSProperties;

  const body = (
    <>
      <span className="shift-stripe" aria-hidden />
      <div className="shift-main">
        {showDate ? (
          <p className="tiny faint strong" style={{ letterSpacing: "0.04em", textTransform: "uppercase" }}>
            {shift.businessDate}
          </p>
        ) : null}
        <p className="shift-times">
          {formatTime(shift.startAt, shift.timezone)}
          <small>to</small>
          {formatTime(shift.endAt, shift.timezone)}
          {endsNextDay ? <small className="badge badge-info">+1 day</small> : null}
        </p>
        <div className="shift-meta">
          <span>
            <MapPinIcon />
            {shift.location.name}
          </span>
          {shift.position || shift.department ? (
            <span>
              <BriefcaseIcon />
              {shift.position?.name ?? shift.department?.name}
            </span>
          ) : null}
          {!compact ? (
            <span>
              <ClockIcon />
              {formatDuration(minutes)} paid
              {shift.breakMinutes > 0 ? ` · ${shift.breakMinutes}m break` : ""}
            </span>
          ) : null}
        </div>
      </div>
      <div className="shift-side">
        {compact ? null : <ShiftStatusBadge lifecycle={lifecycle} />}
        {compact && shift.status === "CANCELLED" ? (
          <span className="badge badge-danger">Cancelled</span>
        ) : null}
      </div>
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        className={`shift-card${lifecycle === "cancelled" ? " is-cancelled" : ""}`}
        style={style}
      >
        {body}
      </Link>
    );
  }

  return (
    <div className={`shift-card${lifecycle === "cancelled" ? " is-cancelled" : ""}`} style={style}>
      {body}
    </div>
  );
}
