"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon, CheckIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";
import { CORRECTION_FIELDS, CORRECTION_REASON_LABELS, CORRECTION_REASONS } from "@/lib/domain";
import { zonedTimeToUtc } from "@/lib/time";

type RecordOption = {
  id: string;
  label: string;
  timezone: string;
  clockInISO: string;
  clockOutISO: string | null;
  breaks: { id: string; label: string; startISO: string; endISO: string | null }[];
};

type Props = {
  records: RecordOption[];
  breakTypes: { id: string; name: string; paid: boolean }[];
  defaultRecordId?: string;
};

function splitISO(iso: string): { date: string; time: string } {
  const date = new Date(iso);
  // The browser's local wall clock is the simplest way to prefill the inputs;
  // the submitted value is converted with the record's own timezone below.
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export function AttendanceCorrectionForm({ records, breakTypes, defaultRecordId }: Props) {
  const router = useRouter();
  const [recordId, setRecordId] = useState(defaultRecordId ?? records[0]?.id ?? "");
  const [field, setField] = useState<string>(CORRECTION_FIELDS.CLOCK_OUT);
  const [reason, setReason] = useState<string>(CORRECTION_REASONS.FORGOT_PUNCH);
  const [explanation, setExplanation] = useState("");
  const [breakId, setBreakId] = useState("");
  const [breakTypeId, setBreakTypeId] = useState(breakTypes[0]?.id ?? "");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const record = useMemo(() => records.find((row) => row.id === recordId) ?? null, [records, recordId]);

  function chooseRecord(nextId: string) {
    setRecordId(nextId);
    setBreakId("");
    setError(null);
  }

  function chooseField(next: string) {
    setField(next);
    setBreakId("");
    setError(null);
    if (next === CORRECTION_FIELDS.CLOCK_OUT && record?.clockOutISO) {
      const parts = splitISO(record.clockOutISO);
      setDate(parts.date);
      setTime(parts.time);
    } else if (next === CORRECTION_FIELDS.CLOCK_IN) {
      const parts = splitISO(record?.clockInISO ?? new Date().toISOString());
      setDate(parts.date);
      setTime(parts.time);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record) return;
    setBusy(true);
    setError(null);
    setSuccess(null);

    const match = /^(\d{1,2}):(\d{2})$/.exec(time);
    if (!date || !match) {
      setError("Choose the corrected date and time.");
      setBusy(false);
      return;
    }
    const proposed = zonedTimeToUtc(date, Number(match[1]), Number(match[2]), record.timezone);

    try {
      const result = await postJson<{ message: string }>("/api/attendance/corrections", {
        attendanceId: record.id,
        field,
        proposedValue: proposed.toISOString(),
        reason,
        explanation: explanation.trim() || null,
        breakId: field === CORRECTION_FIELDS.BREAK_END ? breakId || null : null,
        breakTypeId: field === CORRECTION_FIELDS.BREAK_START ? breakTypeId || null : null,
      });
      setSuccess(result.message);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to submit the correction right now.");
    } finally {
      setBusy(false);
    }
  }

  if (records.length === 0) {
    return (
      <section className="card" aria-labelledby="correction-heading">
        <div className="card-body">
          <h2 className="card-title" id="correction-heading">
            Report a missing punch
          </h2>
          <p className="small muted" style={{ marginTop: 6 }}>
            You have no attendance record in the last 90 days to correct.
          </p>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={onSubmit} className="card" aria-labelledby="correction-heading">
      <div className="card-body stack">
        <div>
          <h2 className="card-title" id="correction-heading">
            Report a missing or wrong punch
          </h2>
          <p className="card-subtitle">
            Your manager reviews the request. The original value stays in the audit history.
          </p>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="correction-record">Attendance record</label>
            <select
              id="correction-record"
              className="select"
              value={recordId}
              onChange={(event) => chooseRecord(event.target.value)}
            >
              {records.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="correction-field">What needs fixing?</label>
            <select
              id="correction-field"
              className="select"
              value={field}
              onChange={(event) => chooseField(event.target.value)}
            >
              {Object.entries(CORRECTION_FIELDS).map(([key, value]) => (
                <option key={key} value={value}>
                  {value === "CLOCK_IN"
                    ? "Clock-in time"
                    : value === "CLOCK_OUT"
                      ? "Clock-out time"
                      : value === "BREAK_START"
                        ? "Break start"
                        : "Break end"}
                </option>
              ))}
            </select>
          </div>

          {field === CORRECTION_FIELDS.BREAK_END ? (
            <div className="field">
              <label htmlFor="correction-break">Break</label>
              <select
                id="correction-break"
                className="select"
                value={breakId}
                onChange={(event) => setBreakId(event.target.value)}
                required
              >
                <option value="">Choose a break</option>
                {(record?.breaks ?? []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {field === CORRECTION_FIELDS.BREAK_START ? (
            <div className="field">
              <label htmlFor="correction-break-type">Break type</label>
              <select
                id="correction-break-type"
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
          ) : null}

          <div className="field">
            <label htmlFor="correction-date">Corrected date</label>
            <input
              id="correction-date"
              type="date"
              className="input"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="correction-time">Corrected time</label>
            <input
              id="correction-time"
              type="time"
              className="input"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              required
            />
            <span className="field-hint">Time in {record?.timezone ?? "the shift time zone"}.</span>
          </div>
        </div>

        <div className="field">
          <label htmlFor="correction-reason">Reason</label>
          <select
            id="correction-reason"
            className="select"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            {Object.entries(CORRECTION_REASON_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="correction-explanation">Explanation (optional)</label>
          <textarea
            id="correction-explanation"
            className="textarea"
            rows={3}
            maxLength={500}
            value={explanation}
            onChange={(event) => setExplanation(event.target.value)}
            placeholder="Add context for your manager."
          />
        </div>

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

        <button
          type="submit"
          className="button"
          disabled={busy || (field === CORRECTION_FIELDS.BREAK_END && !breakId)}
          style={{ width: "fit-content" }}
        >
          {busy ? "Sending…" : "Submit correction request"}
        </button>
      </div>
    </form>
  );
}
