import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/EmptyState";
import { ShiftCard } from "@/components/ShiftCard";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { SHIFT_STATUSES } from "@/lib/domain";
import { groupShiftsByDate, getScheduleData } from "@/lib/queries";
import {
  addDaysISO,
  addMonthsISO,
  dayNumber,
  formatDuration,
  formatISODateLong,
  formatISODateMedium,
  formatISODateShort,
  formatMonthYear,
  isISODate,
  isSameMonth,
  paidMinutes,
  weekdayLong,
  weekdayShort,
} from "@/lib/time";

export const metadata: Metadata = { title: "My Schedule" };

const VIEWS = [
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "day", label: "Day" },
  { key: "list", label: "Upcoming" },
] as const;

type View = (typeof VIEWS)[number]["key"];

function href(view: View, date: string) {
  return `/app/schedule?view=${view}&date=${date}`;
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string }>;
}) {
  const session = await requireEmployee("/app/schedule");
  const params = await searchParams;

  const view: View = (VIEWS.find((entry) => entry.key === params.view)?.key ?? "week") as View;
  const date = isISODate(params.date) ? params.date : session.today;
  const data = await getScheduleData(session, view, date);

  const activeShifts = data.shifts.filter((shift) => shift.status !== SHIFT_STATUSES.CANCELLED);
  const totalMinutes = activeShifts.reduce(
    (total, shift) => total + paidMinutes(shift.startAt, shift.endAt, shift.breakMinutes),
    0,
  );

  let rangeLabel = "";
  let prevHref = "";
  let nextHref = "";
  let currentHref = href(view, session.today);

  if (data.view === "week") {
    rangeLabel = `${formatISODateMedium(data.weekStart)} – ${formatISODateMedium(data.weekEnd)}`;
    prevHref = href("week", addDaysISO(data.weekStart, -7));
    nextHref = href("week", addDaysISO(data.weekStart, 7));
  } else if (data.view === "month") {
    rangeLabel = formatMonthYear(data.monthStart);
    prevHref = href("month", addMonthsISO(data.monthStart, -1));
    nextHref = href("month", addMonthsISO(data.monthStart, 1));
  } else if (data.view === "day") {
    rangeLabel = formatISODateLong(data.anchorDate);
    prevHref = href("day", addDaysISO(data.anchorDate, -1));
    nextHref = href("day", addDaysISO(data.anchorDate, 1));
    currentHref = href("day", session.today);
  } else {
    rangeLabel = `Next 60 days from ${formatISODateMedium(session.today)}`;
  }

  const byDate = groupShiftsByDate(data.shifts);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">My Schedule</h1>
          <p className="page-subtitle">{rangeLabel}</p>
        </div>
        {view !== "list" ? (
          <div className="row" style={{ gap: 6 }}>
            <Link href={prevHref} className="icon-button" aria-label={`Previous ${view}`}>
              <ChevronLeftIcon />
            </Link>
            <Link href={currentHref} className="button button-secondary button-sm">
              {view === "month" ? "This month" : view === "week" ? "This week" : "Today"}
            </Link>
            <Link href={nextHref} className="icon-button" aria-label={`Next ${view}`}>
              <ChevronRightIcon />
            </Link>
          </div>
        ) : null}
      </div>

      <div className="tabs" role="tablist" aria-label="Schedule views">
        {VIEWS.map((entry) => (
          <Link
            key={entry.key}
            href={href(entry.key, entry.key === "list" ? session.today : date)}
            className="tab"
            role="tab"
            aria-current={entry.key === view ? "page" : undefined}
            aria-selected={entry.key === view}
          >
            {entry.label}
          </Link>
        ))}
      </div>

      {view === "week" && data.view === "week" ? (
        <>
          <div className="week-strip" aria-label="Week at a glance">
            {data.dates.map((day) => {
              const dayShifts = (byDate.get(day) ?? []).filter(
                (shift) => shift.status !== SHIFT_STATUSES.CANCELLED,
              );
              return (
                <Link
                  key={day}
                  href={href("day", day)}
                  className="day-pill"
                  data-active={day === session.today}
                  data-today={day === session.today}
                  data-empty={dayShifts.length === 0}
                >
                  <span>{weekdayShort(day)}</span>
                  <b>{dayNumber(day)}</b>
                  <span className="day-pill-dot" aria-hidden />
                  <span className="sr-only">
                    {dayShifts.length} shift{dayShifts.length === 1 ? "" : "s"}
                  </span>
                </Link>
              );
            })}
          </div>

          <div className="stack">
            {data.dates.map((day) => {
              const dayShifts = byDate.get(day) ?? [];
              return (
                <section key={day} className="day-group">
                  <h2 className={`day-heading${day === session.today ? " is-today" : ""}`}>
                    {weekdayLong(day)} · {formatISODateShort(day)}
                    {day === session.today ? " (Today)" : ""}
                  </h2>
                  {dayShifts.length === 0 ? (
                    <p className="small faint" style={{ paddingLeft: 2 }}>
                      No shifts scheduled.
                    </p>
                  ) : (
                    dayShifts.map((shift) => (
                      <ShiftCard
                        key={shift.id}
                        shift={shift}
                        now={session.now}
                        href={`/app/shifts/${shift.id}`}
                      />
                    ))
                  )}
                </section>
              );
            })}
          </div>

          <div className="card">
            <div className="card-body row-between wrap">
              <span className="row small muted" style={{ gap: 6 }}>
                <ClockIcon style={{ width: 15, height: 15 }} />
                Scheduled this week
              </span>
              <span className="strong small">
                {formatDuration(totalMinutes)} paid ·{" "}
                {new Set(activeShifts.map((shift) => shift.businessDate)).size} working days
                {data.shifts.length > activeShifts.length
                  ? ` · ${data.shifts.length - activeShifts.length} cancelled`
                  : ""}
              </span>
            </div>
          </div>
        </>
      ) : null}

      {view === "month" && data.view === "month" ? (
        <>
          <div className="calendar">
            <div className="calendar-weekdays" aria-hidden>
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
            <div className="calendar-grid">
              {data.grid.flat().map((day) => {
                const dayShifts = byDate.get(day) ?? [];
                const active = dayShifts.filter((shift) => shift.status !== SHIFT_STATUSES.CANCELLED);
                const cancelled = dayShifts.some((shift) => shift.status === SHIFT_STATUSES.CANCELLED);
                return (
                  <Link
                    key={day}
                    href={href("day", day)}
                    className={`calendar-cell${isSameMonth(day, data.anchorDate) ? "" : " is-outside"}`}
                    data-selected={day === data.anchorDate}
                    data-today={day === session.today}
                    data-cancelled={cancelled}
                    aria-label={`${formatISODateLong(day)}: ${active.length} shift${active.length === 1 ? "" : "s"}`}
                  >
                    {dayNumber(day)}
                    <span className="calendar-dots" aria-hidden>
                      {active.slice(0, 3).map((shift) => (
                        <i key={shift.id} />
                      ))}
                      {active.length === 0 && cancelled ? <i /> : null}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>

          <section className="stack">
            <div className="page-head">
              <h2 className="card-title">{formatISODateLong(data.anchorDate)}</h2>
              <Link href={href("day", data.anchorDate)} className="card-link">
                Open day view
              </Link>
            </div>
            {(byDate.get(data.anchorDate) ?? []).length === 0 ? (
              <div className="card">
                <EmptyState
                  icon={<CalendarIcon />}
                  title="No shifts on this day"
                  text="Pick another date from the calendar to see scheduled shifts."
                />
              </div>
            ) : (
              (byDate.get(data.anchorDate) ?? []).map((shift) => (
                <ShiftCard key={shift.id} shift={shift} now={session.now} href={`/app/shifts/${shift.id}`} />
              ))
            )}
          </section>

          <div className="card">
            <div className="card-body row-between wrap">
              <span className="row small muted" style={{ gap: 6 }}>
                <ClockIcon style={{ width: 15, height: 15 }} />
                {formatMonthYear(data.monthStart)} total
              </span>
              <span className="strong small">
                {formatDuration(totalMinutes)} paid · {activeShifts.length} shifts
              </span>
            </div>
          </div>
        </>
      ) : null}

      {view === "day" && data.view === "day" ? (
        <>
          <div className="week-strip" aria-label="Week at a glance">
            {Array.from({ length: 7 }, (_, index) => addDaysISO(data.anchorDate, index - 3)).map((day) => (
              <Link
                key={day}
                href={href("day", day)}
                className="day-pill"
                data-active={day === data.anchorDate}
                data-today={day === session.today}
              >
                <span>{weekdayShort(day)}</span>
                <b>{dayNumber(day)}</b>
              </Link>
            ))}
          </div>

          {data.shifts.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<CalendarIcon />}
                title="No shifts on this day"
                text="You are not scheduled to work. Use the arrows or the week strip to browse other days."
              />
            </div>
          ) : (
            <div className="stack-sm">
              {data.shifts.map((shift) => (
                <ShiftCard key={shift.id} shift={shift} now={session.now} href={`/app/shifts/${shift.id}`} />
              ))}
            </div>
          )}
        </>
      ) : null}

      {view === "list" && data.view === "list" ? (
        data.shifts.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<CalendarIcon />}
              title="No upcoming shifts"
              text="Your published shifts for the next two months will appear here."
            />
          </div>
        ) : (
          <div className="stack">
            {Array.from(groupShiftsByDate(data.shifts).entries()).map(([day, shifts]) => (
              <section key={day} className="day-group">
                <h2 className={`day-heading${day === session.today ? " is-today" : ""}`}>
                  {weekdayLong(day)} · {formatISODateShort(day)}
                </h2>
                {shifts.map((shift) => (
                  <ShiftCard key={shift.id} shift={shift} now={session.now} href={`/app/shifts/${shift.id}`} />
                ))}
              </section>
            ))}
          </div>
        )
      ) : null}

      {data.shifts.length === 0 && view === "week" ? (
        <div className="card">
          <EmptyState
            icon={<CalendarIcon />}
            title="Nothing published for this week"
            text="Schedules appear once your manager publishes them. Try another week using the arrows above."
          />
        </div>
      ) : null}
    </div>
  );
}
