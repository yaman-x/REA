"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AlertIcon, CheckIcon, ClockIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

type ShiftOption = {
  id: string;
  label: string;
};

type ActiveBreak = {
  id: string;
  name: string;
  startedLabel: string;
};

type OpenSession = {
  attendanceId: string;
  clockInLabel: string;
  workedLabel: string;
  statusLabel: string;
  activeBreak: ActiveBreak | null;
};

type Props = {
  open: OpenSession | null;
  shifts: ShiftOption[];
  breakTypes: { id: string; name: string; paid: boolean }[];
  verificationMode: string;
  locations: { id: string; name: string }[];
};

export function AttendanceClock({ open, shifts, breakTypes, verificationMode, locations }: Props) {
  const router = useRouter();
  const [shiftId, setShiftId] = useState(shifts[0]?.id ?? "");
  const [locationId, setLocationId] = useState("");
  const [note, setNote] = useState("");
  const [breakTypeId, setBreakTypeId] = useState(breakTypes[0]?.id ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run(action: string, url: string, body: unknown) {
    setBusy(action);
    setError(null);
    setMessage(null);
    try {
      const result = await postJson<{ message: string }>(url, body);
      setMessage(result.message);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to record that action right now.");
    } finally {
      setBusy(null);
    }
  }

  async function clockOut() {
    if (!window.confirm("Clock out now? Your working time will be calculated on the server.")) return;
    await run("clock-out", "/api/attendance/clock-out", { note: note.trim() || null });
  }

  if (open) {
    return (
      <section className="card" aria-labelledby="clock-status-heading">
        <div className="card-body stack">
          <div className="row-between wrap" style={{ gap: 10 }}>
            <div>
              <p className="tiny strong faint" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>
                Current session
              </p>
              <h2 className="card-title" id="clock-status-heading" style={{ fontSize: 20 }}>
                {open.statusLabel}
              </h2>
              <p className="card-subtitle">
                Clocked in at {open.clockInLabel} · {open.workedLabel} recorded
              </p>
            </div>
            <span className="list-icon" aria-hidden>
              <ClockIcon />
            </span>
          </div>

          {open.activeBreak ? (
            <div className="alert alert-info" role="status">
              <ClockIcon />
              <span>
                On {open.activeBreak.name.toLowerCase()} since {open.activeBreak.startedLabel}. The break has no end
                time yet.
              </span>
            </div>
          ) : null}

          {error ? (
            <div className="alert alert-danger" role="alert">
              <AlertIcon />
              <span>{error}</span>
            </div>
          ) : null}
          {message ? (
            <div className="alert alert-success" role="status">
              <CheckIcon />
              <span>{message}</span>
            </div>
          ) : null}

          {open.activeBreak ? (
            <button
              type="button"
              className="button"
              onClick={() => run("break-end", "/api/attendance/breaks/end", {})}
              disabled={busy !== null}
              style={{ width: "fit-content" }}
            >
              {busy === "break-end" ? "Ending…" : "End break"}
            </button>
          ) : (
            <div className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
              <div className="field" style={{ minWidth: 190 }}>
                <label htmlFor="break-type">Break type</label>
                <select
                  id="break-type"
                  className="select"
                  value={breakTypeId}
                  onChange={(event) => setBreakTypeId(event.target.value)}
                >
                  {breakTypes.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                      {row.paid ? " (paid)" : " (unpaid)"}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => run("break-start", "/api/attendance/breaks/start", { breakTypeId })}
                disabled={busy !== null || !breakTypeId}
              >
                {busy === "break-start" ? "Starting…" : "Start break"}
              </button>
            </div>
          )}

          <div className="field">
            <label htmlFor="clock-out-note">Note (optional)</label>
            <input
              id="clock-out-note"
              className="input"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Anything your manager should know about this shift."
            />
          </div>

          <button
            type="button"
            className="button"
            onClick={clockOut}
            disabled={busy !== null}
            style={{ width: "fit-content" }}
          >
            {busy === "clock-out" ? "Recording…" : "Clock out"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="card" aria-labelledby="clock-in-heading">
      <div className="card-body stack">
        <div>
          <h2 className="card-title" id="clock-in-heading">
            Clock in
          </h2>
          <p className="card-subtitle">
            {shifts.length === 0
              ? "No shift is open for clock-in right now."
              : "Your scheduled shift is ready for clock-in."}
          </p>
        </div>

        {shifts.length === 0 ? (
          <p className="small muted">
            Clock-in opens before your shift starts and closes once the shift ends. If you missed the window, submit a
            correction below.
          </p>
        ) : (
          <>
            <div className="field">
              <label htmlFor="clock-in-shift">Shift</label>
              <select
                id="clock-in-shift"
                className="select"
                value={shiftId}
                onChange={(event) => setShiftId(event.target.value)}
              >
                {shifts.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </div>

            {verificationMode === "LOCATION" ? (
              <div className="field">
                <label htmlFor="clock-in-location">Work location</label>
                <select
                  id="clock-in-location"
                  className="select"
                  value={locationId}
                  onChange={(event) => setLocationId(event.target.value)}
                  required
                >
                  <option value="">Choose your location</option>
                  {locations.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
                <span className="field-hint">
                  Your organization asks you to confirm a workplace. No GPS or device location is collected.
                </span>
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="clock-in-note">Note (optional)</label>
              <input
                id="clock-in-note"
                className="input"
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>

            {error ? (
              <div className="alert alert-danger" role="alert">
                <AlertIcon />
                <span>{error}</span>
              </div>
            ) : null}

            <button
              type="button"
              className="button"
              onClick={() =>
                run("clock-in", "/api/attendance/clock-in", {
                  shiftId,
                  locationId: verificationMode === "LOCATION" ? locationId : null,
                  note: note.trim() || null,
                })
              }
              disabled={busy !== null || !shiftId || (verificationMode === "LOCATION" && !locationId)}
              style={{ width: "fit-content" }}
            >
              {busy === "clock-in" ? "Recording…" : "Clock in"}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
