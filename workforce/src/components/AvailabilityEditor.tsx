"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon, CloseIcon, PlusIcon } from "@/components/icons";
import { ApiClientError, postJson, apiFetch } from "@/lib/client";
import { DAY_NAMES } from "@/lib/domain";
import { minutesToLabel, minutesToTimeInput, timeInputToMinutes } from "@/lib/time";

type DayRow = {
  dayOfWeek: number;
  isAvailable: boolean;
  start: string;
  end: string;
};

type ExceptionRow = {
  id: string;
  date: string;
  isAvailable: boolean;
  startMinute: number | null;
  endMinute: number | null;
  note: string | null;
};

function toRows(days: { dayOfWeek: number; isAvailable: boolean; startMinute: number | null; endMinute: number | null }[]) {
  return days.map<DayRow>((day) => ({
    dayOfWeek: day.dayOfWeek,
    isAvailable: day.isAvailable,
    start: minutesToTimeInput(day.startMinute) || "17:00",
    end: minutesToTimeInput(day.endMinute) || "23:00",
  }));
}

export function AvailabilityEditor({
  days,
  timezone,
}: {
  days: { dayOfWeek: number; isAvailable: boolean; startMinute: number | null; endMinute: number | null }[];
  timezone: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<DayRow[]>(toRows(days));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function update(dayOfWeek: number, patch: Partial<DayRow>) {
    setRows((current) => current.map((row) => (row.dayOfWeek === dayOfWeek ? { ...row, ...patch } : row)));
    setSuccess(null);
  }

  async function save() {
    setError(null);
    setSuccess(null);

    const payload = [];
    for (const row of rows) {
      if (row.isAvailable) {
        const start = timeInputToMinutes(row.start);
        const end = timeInputToMinutes(row.end);
        if (start === null || end === null) {
          setError(`Enter valid times for ${DAY_NAMES[row.dayOfWeek]}.`);
          return;
        }
        if (start >= end) {
          setError(`${DAY_NAMES[row.dayOfWeek]}: the end time must be after the start time.`);
          return;
        }
        payload.push({ dayOfWeek: row.dayOfWeek, isAvailable: true, startMinute: start, endMinute: end });
      } else {
        payload.push({ dayOfWeek: row.dayOfWeek, isAvailable: false, startMinute: null, endMinute: null });
      }
    }

    setBusy(true);
    try {
      const result = await apiFetch<{ message: string }>("/api/availability", {
        method: "PUT",
        body: JSON.stringify({ days: payload }),
      });
      setSuccess(result.message);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to save your availability.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {error ? (
        <div className="alert alert-danger" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </div>
      ) : null}
      {success ? (
        <div className="alert alert-success" role="status">
          <CheckIcon />
          <span>{success}</span>
        </div>
      ) : null}

      <div>
        {rows.map((row) => (
          <div key={row.dayOfWeek} className="avail-row">
            <span className="avail-day">{DAY_NAMES[row.dayOfWeek].slice(0, 3)}</span>
            <button
              type="button"
              className="switch"
              role="switch"
              aria-checked={row.isAvailable}
              aria-label={`${DAY_NAMES[row.dayOfWeek]} available`}
              onClick={() => update(row.dayOfWeek, { isAvailable: !row.isAvailable })}
            />
            {row.isAvailable ? (
              <div className="avail-times">
                <label className="sr-only" htmlFor={`start-${row.dayOfWeek}`}>
                  {DAY_NAMES[row.dayOfWeek]} start time
                </label>
                <input
                  id={`start-${row.dayOfWeek}`}
                  type="time"
                  className="input"
                  value={row.start}
                  onChange={(event) => update(row.dayOfWeek, { start: event.target.value })}
                />
                <span className="tiny faint">to</span>
                <label className="sr-only" htmlFor={`end-${row.dayOfWeek}`}>
                  {DAY_NAMES[row.dayOfWeek]} end time
                </label>
                <input
                  id={`end-${row.dayOfWeek}`}
                  type="time"
                  className="input"
                  value={row.end}
                  onChange={(event) => update(row.dayOfWeek, { end: event.target.value })}
                />
              </div>
            ) : (
              <span className="small faint">Unavailable</span>
            )}
          </div>
        ))}
      </div>

      <div className="row-between wrap">
        <span className="tiny faint">Times are in {timezone}.</span>
        <button type="button" className="button" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save availability"}
        </button>
      </div>
    </div>
  );
}

export function ExceptionsEditor({ exceptions, today }: { exceptions: ExceptionRow[]; today: string }) {
  const router = useRouter();
  const [date, setDate] = useState(today);
  const [isAvailable, setIsAvailable] = useState(true);
  const [start, setStart] = useState("12:00");
  const [end, setEnd] = useState("20:00");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const startMinute = isAvailable ? timeInputToMinutes(start) : null;
      const endMinute = isAvailable ? timeInputToMinutes(end) : null;
      if (isAvailable && (startMinute === null || endMinute === null || startMinute >= endMinute)) {
        setError("The end time must be after the start time.");
        setBusy(false);
        return;
      }
      await postJson("/api/availability/exceptions", {
        date,
        isAvailable,
        startMinute,
        endMinute,
        note: note.trim() || null,
      });
      setSuccess(`Exception saved for ${date}.`);
      setNote("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to save that exception.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Remove this availability exception?")) return;
    setRemoving(id);
    setError(null);
    try {
      await postJson(`/api/availability/exceptions/${id}/delete`, {});
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to remove that exception.");
    } finally {
      setRemoving(null);
    }
  }

  return (
    <div className="stack">
      {error ? (
        <div className="alert alert-danger" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </div>
      ) : null}
      {success ? (
        <div className="alert alert-success" role="status">
          <CheckIcon />
          <span>{success}</span>
        </div>
      ) : null}

      {exceptions.length === 0 ? (
        <p className="small muted">No dated exceptions. Your recurring weekly availability applies to every week.</p>
      ) : (
        <div className="list">
          {exceptions.map((exception) => (
            <div key={exception.id} className="list-item">
              <span
                className={`list-icon ${exception.isAvailable ? "is-success" : "is-warning"}`}
                aria-hidden
              >
                {exception.isAvailable ? <CheckIcon /> : <CloseIcon />}
              </span>
              <div className="list-body">
                <p className="list-title">{exception.date}</p>
                <p className="list-text">
                  {exception.isAvailable
                    ? exception.startMinute !== null && exception.endMinute !== null
                      ? `Available ${minutesToLabel(exception.startMinute)} – ${minutesToLabel(exception.endMinute)}`
                      : "Available all day"
                    : "Not available"}
                </p>
                {exception.note ? <p className="list-meta">{exception.note}</p> : null}
              </div>
              <button
                type="button"
                className="button button-ghost button-sm"
                onClick={() => remove(exception.id)}
                disabled={removing === exception.id}
              >
                {removing === exception.id ? "Removing…" : "Remove"}
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={add} className="stack-sm" style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
        <p className="card-title" style={{ fontSize: 13 }}>
          Add a specific date exception
        </p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="exception-date">Date</label>
            <input
              id="exception-date"
              type="date"
              className="input"
              min={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="exception-kind">Availability</label>
            <select
              id="exception-kind"
              className="select"
              value={isAvailable ? "yes" : "no"}
              onChange={(event) => setIsAvailable(event.target.value === "yes")}
            >
              <option value="yes">Available</option>
              <option value="no">Not available</option>
            </select>
          </div>
          {isAvailable ? (
            <>
              <div className="field">
                <label htmlFor="exception-start">From</label>
                <input
                  id="exception-start"
                  type="time"
                  className="input"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="exception-end">To</label>
                <input
                  id="exception-end"
                  type="time"
                  className="input"
                  value={end}
                  onChange={(event) => setEnd(event.target.value)}
                />
              </div>
            </>
          ) : null}
          <div className="field form-span-2">
            <label htmlFor="exception-note">Note (optional)</label>
            <input
              id="exception-note"
              className="input"
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="e.g. doctor's appointment"
            />
          </div>
        </div>
        <button type="submit" className="button button-secondary button-sm" disabled={busy}>
          <PlusIcon style={{ width: 14, height: 14 }} />
          {busy ? "Saving…" : "Save exception"}
        </button>
      </form>
    </div>
  );
}
