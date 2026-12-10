import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";

import { AttendanceClock } from "@/components/AttendanceClock";
import { EmptyState } from "@/components/EmptyState";
import { ShiftCountdown } from "@/components/Countdown";
import { ShiftCard } from "@/components/ShiftCard";
import { ShiftStatusBadge } from "@/components/Badges";
import {
  BriefcaseIcon,
  BuildingIcon,
  CalendarIcon,
  ClockIcon,
  InfoIcon,
  MapPinIcon,
  MegaphoneIcon,
  SparkIcon,
  UmbrellaIcon,
} from "@/components/icons";
import { employeeInitials, requireEmployee } from "@/lib/auth";
import { ATTENDANCE_STATUS_LABELS, shiftLifecycle } from "@/lib/domain";
import { getDashboardAttendance } from "@/lib/attendance-service";
import { getDashboardData } from "@/lib/queries";
import {
  formatDuration,
  formatISODateLong,
  formatISODateShort,
  formatTime,
  minutesSinceMidnight,
  paidMinutes,
  relativeDayLabel,
} from "@/lib/time";

export const metadata: Metadata = { title: "Home" };

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default async function DashboardPage() {
  const session = await requireEmployee("/app");
  const [data, attendance] = await Promise.all([
    getDashboardData(session),
    getDashboardAttendance(session),
  ]);
  const { employee } = session;
  const attendanceLocations = Array.from(
    new Map(
      [
        ...employee.locations.map((row) => row.location),
        ...(employee.primaryLocation ? [employee.primaryLocation] : []),
      ].map((row) => [row.id, { id: row.id, name: row.name }]),
    ).values(),
  );

  const firstName = employee.firstName;
  const hour = Math.floor(minutesSinceMidnight(session.now, session.timezone) / 60);
  const nextShift = data.nextShift;
  const nextLifecycle = nextShift ? shiftLifecycle(nextShift, session.now) : null;
  const pendingCount = data.pendingTimeOff.length + data.pendingSwaps.length;

  return (
    <div className="page">
      <section className="welcome" aria-labelledby="welcome-heading">
        <div className="welcome-row">
          <span className="avatar" aria-hidden>
            {employeeInitials(employee)}
          </span>
          <div>
            <p className="welcome-eyebrow">
              {greeting(hour)} · {formatISODateShort(session.today)}
            </p>
            <h1 className="welcome-name" id="welcome-heading">
              {firstName}
            </h1>
          </div>
        </div>
        <div className="welcome-meta">
          <span>
            <BriefcaseIcon />
            {employee.department?.name ?? "No department assigned"}
          </span>
          <span>
            <MapPinIcon />
            {employee.primaryLocation?.name ?? "No location assigned"}
          </span>
          <span>
            <CalendarIcon />
            {formatISODateLong(session.today)}
          </span>
        </div>
      </section>

      <div className="dashboard-grid">
        <div className="stack">
          <section aria-labelledby="next-shift-heading">
            <h2 id="next-shift-heading" className="sr-only">
              Next shift
            </h2>
            {nextShift && nextLifecycle ? (
              <div
                className="next-shift"
                style={{ "--shift-color": nextShift.position?.color ?? "var(--primary)" } as CSSProperties}
              >
                <div className="row-between wrap">
                  <p className="next-shift-label">
                    <SparkIcon style={{ width: 14, height: 14 }} />
                    {nextLifecycle === "in_progress" ? "You are on shift" : "Next shift"}
                  </p>
                  <ShiftStatusBadge lifecycle={nextLifecycle} />
                </div>

                <p className="next-shift-time">
                  {formatTime(nextShift.startAt, nextShift.timezone)}
                  <span
                    style={{
                      fontSize: 17,
                      fontWeight: 600,
                      color: "var(--text-muted)",
                      marginLeft: 6,
                      letterSpacing: 0,
                    }}
                  >
                    – {formatTime(nextShift.endAt, nextShift.timezone)}
                  </span>
                </p>

                <p className="next-shift-date">
                  {relativeDayLabel(nextShift.businessDate, session.today)} ·{" "}
                  {formatISODateLong(nextShift.businessDate)}
                </p>

                <div className="next-shift-place">
                  <span>
                    <MapPinIcon style={{ width: 14, height: 14, verticalAlign: "-2px" }} />{" "}
                    {nextShift.location.name}
                  </span>
                  {nextShift.department ? <span>{nextShift.department.name}</span> : null}
                  {nextShift.position ? <span>{nextShift.position.name}</span> : null}
                  <span>
                    {formatDuration(paidMinutes(nextShift.startAt, nextShift.endAt, nextShift.breakMinutes))}{" "}
                    paid
                  </span>
                  <span>{nextShift.breakMinutes > 0 ? `${nextShift.breakMinutes} min break` : "No unpaid break"}</span>
                </div>

                <ShiftCountdown
                  startAt={nextShift.startAt.toISOString()}
                  endAt={nextShift.endAt.toISOString()}
                  startsLabel="Starts in"
                  activeLabel="On shift now"
                />

                <div className="row wrap" style={{ marginTop: 14, gap: 8 }}>
                  <Link
                    href={`/app/schedule?view=week&date=${nextShift.businessDate}`}
                    className="button button-secondary button-sm"
                  >
                    Week of {formatISODateShort(nextShift.businessDate)}
                  </Link>
                  <Link href={`/app/shifts/${nextShift.id}`} className="button button-ghost button-sm">
                    Shift details
                  </Link>
                </div>
              </div>
            ) : (
              <div className="card">
                <EmptyState
                  icon={<CalendarIcon />}
                  title="No upcoming shifts"
                  text="When your manager publishes the next schedule, your shifts will appear here."
                  action={{ href: "/app/schedule", label: "Open my schedule" }}
                />
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="today-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="today-heading">
                  Today
                </h2>
                <p className="card-subtitle">{formatISODateLong(session.today)}</p>
              </div>
              <Link href="/app/schedule?view=day" className="card-link">
                Day view
              </Link>
            </div>
            <div className="card-body stack-sm">
              {data.todayShifts.length === 0 ? (
                <div className="alert">
                  <InfoIcon />
                  <span>No shift scheduled today. Use the free time, and check your upcoming shifts below.</span>
                </div>
              ) : (
                data.todayShifts.map((shift) => (
                  <ShiftCard key={shift.id} shift={shift} now={session.now} href={`/app/shifts/${shift.id}`} />
                ))
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="upcoming-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="upcoming-heading">
                  Upcoming shifts
                </h2>
                <p className="card-subtitle">Next five scheduled shifts</p>
              </div>
              <Link href="/app/schedule" className="card-link">
                Full schedule
              </Link>
            </div>
            <div className="card-body stack-sm">
              {data.upcomingShifts.length === 0 ? (
                <EmptyState
                  icon={<CalendarIcon />}
                  title="Nothing scheduled yet"
                  text="Published shifts for the coming weeks will show up here."
                />
              ) : (
                data.upcomingShifts.map((shift) => (
                  <div key={shift.id} className="stack-sm">
                    <p className="tiny strong faint" style={{ letterSpacing: "0.05em", textTransform: "uppercase" }}>
                      {relativeDayLabel(shift.businessDate, session.today)}
                    </p>
                    <ShiftCard shift={shift} now={session.now} href={`/app/shifts/${shift.id}`} />
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        <div className="stack">
          <section aria-labelledby="my-attendance-heading">
            <h2 id="my-attendance-heading" className="sr-only">
              My attendance
            </h2>
            <div className="row-between wrap" style={{ marginBottom: 8, gap: 8 }}>
              <p className="tiny strong faint" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>
                My attendance
              </p>
              <Link href="/app/attendance" className="card-link">
                Attendance history
              </Link>
            </div>
            <AttendanceClock
              open={
                attendance.openRecord && attendance.openMetrics && attendance.openStatus
                  ? {
                      attendanceId: attendance.openRecord.id,
                      clockInLabel: formatTime(attendance.openRecord.clockInAt, attendance.openRecord.timezone),
                      workedLabel: formatDuration(attendance.openMetrics.workedMinutes),
                      statusLabel:
                        ATTENDANCE_STATUS_LABELS[attendance.openStatus] ?? attendance.openStatus,
                      activeBreak: (() => {
                        const active = attendance.openRecord.breaks.find((row) => row.endedAt == null);
                        return active
                          ? {
                              id: active.id,
                              name: active.breakType.name,
                              startedLabel: formatTime(active.startedAt, attendance.openRecord.timezone),
                            }
                          : null;
                      })(),
                    }
                  : null
              }
              shifts={attendance.clockable.map((shift) => ({
                id: shift.id,
                label: `${formatISODateShort(shift.businessDate)} · ${formatTime(
                  shift.startAt,
                  shift.timezone,
                )}–${formatTime(shift.endAt, shift.timezone)} · ${shift.location.name}`,
              }))}
              breakTypes={attendance.breakTypes.map((row) => ({ id: row.id, name: row.name, paid: row.paid }))}
              verificationMode={attendance.policy.verificationMode}
              locations={attendanceLocations}
            />
            <p className="tiny faint" style={{ marginTop: 6 }}>
              Breaks are managed on the attendance page.
            </p>
          </section>

          <section className="card" aria-labelledby="week-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="week-heading">
                  This week
                </h2>
                <p className="card-subtitle">
                  {formatISODateShort(data.weekStart)} – {formatISODateShort(data.weekEnd)}
                </p>
              </div>
              <Link href={`/app/schedule?view=week&date=${data.weekStart}`} className="card-link">
                View
              </Link>
            </div>
            <div className="card-body">
              <div className="stat-grid">
                <div className="stat">
                  <p className="stat-label">
                    <CalendarIcon style={{ width: 13, height: 13 }} /> Shifts
                  </p>
                  <p className="stat-value">{data.week.shiftCount}</p>
                  <p className="stat-hint">scheduled</p>
                </div>
                <div className="stat">
                  <p className="stat-label">
                    <ClockIcon style={{ width: 13, height: 13 }} /> Hours
                  </p>
                  <p className="stat-value">{formatDuration(data.week.minutes)}</p>
                  <p className="stat-hint">paid time</p>
                </div>
                <div className="stat">
                  <p className="stat-label">
                    <BuildingIcon style={{ width: 13, height: 13 }} /> Days
                  </p>
                  <p className="stat-value">{data.week.workingDays}</p>
                  <p className="stat-hint">working days</p>
                </div>
                <div className="stat">
                  <p className="stat-label">
                    <UmbrellaIcon style={{ width: 13, height: 13 }} /> Day off
                  </p>
                  <p className="stat-value" style={{ fontSize: 16, lineHeight: 1.4 }}>
                    {data.nextDayOff ? formatISODateShort(data.nextDayOff) : "—"}
                  </p>
                  <p className="stat-hint">next day off</p>
                </div>
              </div>

              <div className="week-strip" style={{ marginTop: 14 }} aria-label="Days worked this week">
                {data.week.dates.map((date) => {
                  const worked = data.week.workingDates.includes(date);
                  const isToday = date === session.today;
                  return (
                    <Link
                      key={date}
                      href={`/app/schedule?view=day&date=${date}`}
                      className="day-pill"
                      data-today={isToday}
                      data-empty={!worked}
                      style={{ minHeight: 50 }}
                    >
                      <span>{formatISODateShort(date).split(",")[0]}</span>
                      <b>{Number(date.slice(8, 10))}</b>
                      <span className="day-pill-dot" aria-hidden />
                      <span className="sr-only">{worked ? "Working" : "Not working"}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="card" aria-labelledby="requests-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="requests-heading">
                  Pending requests
                </h2>
                <p className="card-subtitle">
                  {pendingCount === 0 ? "Nothing waiting on a decision" : `${pendingCount} awaiting a decision`}
                </p>
              </div>
            </div>
            <div className="card-body">
              {pendingCount === 0 ? (
                <EmptyState
                  icon={<UmbrellaIcon />}
                  title="No pending requests"
                  text="Time-off and shift-swap requests you submit will be tracked here."
                />
              ) : (
                <div className="list">
                  {data.pendingTimeOff.map((request) => (
                    <Link key={request.id} href="/app/time-off" className="list-item">
                      <span className="list-icon is-warning">
                        <UmbrellaIcon />
                      </span>
                      <div className="list-body">
                        <p className="list-title">Time off · {request.type.name}</p>
                        <p className="list-text">
                          {formatISODateShort(request.startDate)}
                          {request.startDate !== request.endDate
                            ? ` – ${formatISODateShort(request.endDate)}`
                            : ""}
                        </p>
                      </div>
                      <span className="badge badge-warning">Pending</span>
                    </Link>
                  ))}
                  {data.pendingSwaps.map((request) => (
                    <Link key={request.id} href="/app/swaps" className="list-item">
                      <span className="list-icon">
                        <ClockIcon />
                      </span>
                      <div className="list-body">
                        <p className="list-title">Shift swap</p>
                        <p className="list-text">
                          {request.requesterEmployeeId === employee.id
                            ? "Waiting for the other employee"
                            : "Waiting for your response"}
                        </p>
                      </div>
                      <span className="badge badge-info">
                        {request.requesterEmployeeId === employee.id ? "Sent" : "Action needed"}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
              <div className="row wrap" style={{ marginTop: 12, gap: 8 }}>
                <Link href="/app/time-off" className="button button-secondary button-sm">
                  Request time off
                </Link>
                <Link href="/app/swaps" className="button button-ghost button-sm">
                  Shift swaps
                </Link>
              </div>
            </div>
          </section>

          <section className="card" aria-labelledby="swaps-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="swaps-heading">
                  Shift swaps
                </h2>
                <p className="card-subtitle">Give away, exchange or claim a shift</p>
              </div>
              <Link href="/app/swaps" className="card-link">
                Open swaps
              </Link>
            </div>
            <div className="card-body">
              <div className="row wrap" style={{ gap: 18 }}>
                <div>
                  <p className="stat-value" style={{ fontSize: 22 }}>{data.swapSummary.received}</p>
                  <p className="tiny faint">for you</p>
                </div>
                <div>
                  <p className="stat-value" style={{ fontSize: 22 }}>{data.swapSummary.available}</p>
                  <p className="tiny faint">open offers</p>
                </div>
                <div>
                  <p className="stat-value" style={{ fontSize: 22 }}>{data.swapSummary.awaiting}</p>
                  <p className="tiny faint">awaiting manager</p>
                </div>
                <div>
                  <p className="stat-value" style={{ fontSize: 22 }}>{data.swapSummary.completed}</p>
                  <p className="tiny faint">completed</p>
                </div>
              </div>
              {data.swapSummary.received === 0 && data.swapSummary.available === 0 ? (
                <p className="small muted" style={{ marginTop: 10 }}>
                  No swap requests need your attention. You can offer an upcoming shift from the swaps page.
                </p>
              ) : (
                <Link href="/app/swaps" className="button button-sm" style={{ marginTop: 12 }}>
                  Review swap activity
                </Link>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="announcements-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="announcements-heading">
                  Announcements
                </h2>
                <p className="card-subtitle">From your workplace</p>
              </div>
            </div>
            <div className="card-body">
              {data.announcements.length === 0 ? (
                <EmptyState icon={<MegaphoneIcon />} title="No announcements" text="Updates from your managers will appear here." />
              ) : (
                <div className="list">
                  {data.announcements.map((announcement) => (
                    <article key={announcement.id} className="list-item">
                      <span className="list-icon">
                        <MegaphoneIcon />
                      </span>
                      <div className="list-body">
                        <p className="list-title">{announcement.title}</p>
                        <p className="list-text">{announcement.body}</p>
                        <p className="list-meta">
                          {announcement.authorName} · {formatISODateShort(announcement.createdAt.toISOString().slice(0, 10))}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="notif-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="notif-heading">
                  Notifications
                </h2>
                <p className="card-subtitle">
                  {data.unreadNotifications === 0
                    ? "You are all caught up"
                    : `${data.unreadNotifications} unread update${data.unreadNotifications === 1 ? "" : "s"}`}
                </p>
              </div>
              <Link href="/app/notifications" className="card-link">
                Open
              </Link>
            </div>
            <div className="card-body">
              <div className="alert alert-info">
                <InfoIcon />
                <span>
                  Schedule changes, request decisions and announcements are delivered to your notification centre.
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
