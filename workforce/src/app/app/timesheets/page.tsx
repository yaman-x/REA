import type { Metadata } from "next";

import { TimesheetStatusBadge } from "@/components/Badges";
import { EmptyState } from "@/components/EmptyState";
import { TimesheetFlagForm } from "@/components/TimesheetFlagForm";
import { ChartIcon, InfoIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { getEmployeeTimesheets } from "@/lib/timesheet-service";
import { formatDuration, formatISODateLong, formatISODateMedium } from "@/lib/time";

export const metadata: Metadata = { title: "My timesheets" };

export default async function TimesheetsPage() {
  const session = await requireEmployee("/app/timesheets");
  const data = await getEmployeeTimesheets(session);
  const periods = data.periods.filter((period) => period.entries.length > 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">My timesheets</h1>
          <p className="page-subtitle">
            Your recorded hours by pay period. If something looks wrong, flag it. Your manager reviews it.
          </p>
        </div>
      </div>

      <p className="inline-note">
        <InfoIcon /> Timesheets are built from your clock-in and clock-out records. You cannot edit hours
        here. A flag never changes the numbers.
      </p>

      {periods.length === 0 ? (
        <EmptyState
          icon={<ChartIcon />}
          title="No timesheets yet"
          text="Your timesheet appears here after a manager calculates the pay period."
          action={{ href: "/app/attendance", label: "Open attendance" }}
        />
      ) : (
        <div className="stack">
          {periods.map((period) => (
            <section key={period.id} className="card" aria-labelledby={`period-${period.id}`}>
              <div className="card-body stack">
                <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <h2 className="card-title" id={`period-${period.id}`}>
                      {formatISODateMedium(period.startDate)} – {formatISODateMedium(period.endDate)}
                    </h2>
                    <p className="card-subtitle">
                      {period.entries.length} day{period.entries.length === 1 ? "" : "s"} ·{" "}
                      {period.status === "CLOSED" ? "Pay period closed" : "Pay period open"}
                    </p>
                  </div>
                  <div className="row wrap" style={{ gap: 16 }}>
                    <div>
                      <p className="stat-label">Regular</p>
                      <p className="stat-value" style={{ fontSize: 20 }}>
                        {formatDuration(period.totals.regularMinutes)}
                      </p>
                    </div>
                    <div>
                      <p className="stat-label">Overtime</p>
                      <p className="stat-value" style={{ fontSize: 20 }}>
                        {formatDuration(period.totals.overtimeMinutes)}
                      </p>
                    </div>
                    <div>
                      <p className="stat-label">Unpaid breaks</p>
                      <p className="stat-value" style={{ fontSize: 20 }}>
                        {formatDuration(period.totals.breakMinutesDeducted)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="stack-sm">
                  {period.entries.map((entry) => (
                    <div key={entry.id} className="card" style={{ boxShadow: "none" }}>
                      <div className="card-body stack-sm">
                        <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
                          <div>
                            <p className="card-title" style={{ fontSize: 15 }}>
                              {formatISODateLong(entry.businessDate)}
                            </p>
                            <p className="card-subtitle">
                              Regular {formatDuration(entry.regularMinutes)} · Overtime{" "}
                              {formatDuration(entry.overtimeMinutes)} · Break{" "}
                              {formatDuration(entry.breakMinutesDeducted)} deducted
                            </p>
                          </div>
                          <TimesheetStatusBadge status={entry.status} />
                        </div>

                        {entry.missingPunchFlag ? (
                          <p className="tiny" style={{ color: "var(--danger)" }}>
                            Missing clock-out. The hours are not counted until attendance is corrected.
                          </p>
                        ) : null}
                        {entry.rejectionReason ? (
                          <p className="tiny">
                            <strong>Manager note:</strong> {entry.rejectionReason}
                          </p>
                        ) : null}
                        {entry.employeeFlagNote ? (
                          <p className="tiny muted">
                            <strong>Your flag:</strong> {entry.employeeFlagNote}
                          </p>
                        ) : null}
                        <div>
                          <TimesheetFlagForm entryId={entry.id} existingNote={entry.employeeFlagNote} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
