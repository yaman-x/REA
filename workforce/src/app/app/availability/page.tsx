import type { Metadata } from "next";

import { AvailabilityEditor, ExceptionsEditor } from "@/components/AvailabilityEditor";
import { InfoIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { DAY_NAMES } from "@/lib/domain";
import { getAvailabilityData } from "@/lib/queries";
import { formatDuration, minutesToLabel } from "@/lib/time";

export const metadata: Metadata = { title: "Availability" };

export default async function AvailabilityPage() {
  const session = await requireEmployee("/app/availability");
  const { days, exceptions } = await getAvailabilityData(session);

  const availableDays = days.filter((day) => day.isAvailable);
  const weeklyMinutes = availableDays.reduce((total, day) => {
    if (day.startMinute === null || day.endMinute === null) return total;
    return total + Math.max(0, day.endMinute - day.startMinute);
  }, 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Availability</h1>
          <p className="page-subtitle">Tell your manager when you can work.</p>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Available days</p>
          <p className="stat-value">
            {availableDays.length}
            <span className="tiny faint" style={{ fontSize: 13, fontWeight: 600 }}>
              /7
            </span>
          </p>
          <p className="stat-hint">recurring each week</p>
        </div>
        <div className="stat">
          <p className="stat-label">Weekly window</p>
          <p className="stat-value">{formatDuration(weeklyMinutes)}</p>
          <p className="stat-hint">total availability</p>
        </div>
        <div className="stat">
          <p className="stat-label">Exceptions</p>
          <p className="stat-value">{exceptions.length}</p>
          <p className="stat-hint">specific dates</p>
        </div>
        <div className="stat">
          <p className="stat-label">Time zone</p>
          <p className="stat-value" style={{ fontSize: 14, lineHeight: 1.5 }}>
            {session.timezone.split("/")[1]?.replace("_", " ") ?? session.timezone}
          </p>
          <p className="stat-hint">{session.timezone}</p>
        </div>
      </div>

      <section className="card" aria-labelledby="weekly-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="weekly-heading">
              Weekly availability
            </h2>
            <p className="card-subtitle">Recurring hours that repeat every week</p>
          </div>
        </div>
        <div className="card-body">
          <AvailabilityEditor days={days} timezone={session.timezone} />
        </div>
      </section>

      <section className="card" aria-labelledby="summary-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="summary-heading">
              Current overview
            </h2>
            <p className="card-subtitle">What your manager sees</p>
          </div>
        </div>
        <div className="card-body">
          <div className="stack-sm">
            {days.map((day) => (
              <div key={day.dayOfWeek} className="row-between" style={{ fontSize: 13 }}>
                <span className="strong">{DAY_NAMES[day.dayOfWeek]}</span>
                <span className={day.isAvailable ? "muted" : "faint"}>
                  {day.isAvailable
                    ? `${minutesToLabel(day.startMinute)} – ${minutesToLabel(day.endMinute)}`
                    : "Not available"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="exceptions-heading">
        <div className="card-head">
          <div>
            <h2 className="card-title" id="exceptions-heading">
              Temporary availability changes
            </h2>
            <p className="card-subtitle">One-off changes for a specific date, on top of your weekly pattern</p>
          </div>
        </div>
        <div className="card-body">
          <ExceptionsEditor exceptions={exceptions} today={session.today} />
        </div>
      </section>

      <div className="alert alert-info">
        <InfoIcon />
        <span>
          Saved availability applies immediately. Your manager sees it when schedules are built, and the scheduler
          blocks shifts outside these hours unless a manager records an override note. A dated change overrides your
          weekly pattern for that day only.
        </span>
      </div>
    </div>
  );
}
