"use client";

import { useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/icons";
import { ApiClientError, patchJson } from "@/lib/client";
import { ATTENDANCE_VERIFICATION_HELP, ATTENDANCE_VERIFICATION_LABELS } from "@/lib/domain";

type Policy = {
  earlyClockInMinutes: number;
  graceMinutes: number;
  earlyDepartureGraceMinutes: number;
  missedClockInMinutes: number;
  missingClockOutMinutes: number;
  absenceAfterMinutes: number;
  verificationMode: string;
};

const FIELDS: { key: keyof Policy; label: string; hint: string }[] = [
  {
    key: "earlyClockInMinutes",
    label: "Early clock-in window (minutes)",
    hint: "How many minutes before the scheduled start an employee may clock in.",
  },
  {
    key: "graceMinutes",
    label: "Late-arrival grace (minutes)",
    hint: "A clock-in later than start plus this grace period is a late arrival.",
  },
  {
    key: "earlyDepartureGraceMinutes",
    label: "Early-departure grace (minutes)",
    hint: "A clock-out earlier than end minus this grace period is an early departure.",
  },
  {
    key: "missedClockInMinutes",
    label: "Missed clock-in alert (minutes after start)",
    hint: "When a shift with no clock-in becomes a missed clock-in.",
  },
  {
    key: "missingClockOutMinutes",
    label: "Missing clock-out alert (minutes after end)",
    hint: "When an open session becomes a missing clock-out.",
  },
  {
    key: "absenceAfterMinutes",
    label: "Absence threshold (minutes after start)",
    hint: "Absence is only reported after this window. It is never assumed at shift start.",
  },
];

export function AttendancePolicyForm({ policy }: { policy: Policy }) {
  const [values, setValues] = useState<Policy>(policy);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const result = await patchJson<{ message: string }>("/api/manage/attendance/policy", {
        earlyClockInMinutes: values.earlyClockInMinutes,
        graceMinutes: values.graceMinutes,
        earlyDepartureGraceMinutes: values.earlyDepartureGraceMinutes,
        missedClockInMinutes: values.missedClockInMinutes,
        missingClockOutMinutes: values.missingClockOutMinutes,
        absenceAfterMinutes: values.absenceAfterMinutes,
        verificationMode: values.verificationMode,
      });
      setMessage(result.message);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to save the attendance rules.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card" aria-labelledby="attendance-rules-heading">
      <div className="card-body stack">
        <div>
          <h2 className="card-title" id="attendance-rules-heading">
            Attendance rules
          </h2>
          <p className="card-subtitle">Every threshold is configurable for your organization.</p>
        </div>

        <div className="form-grid">
          {FIELDS.map((field) => (
            <div className="field" key={field.key}>
              <label htmlFor={`attendance-${field.key}`}>{field.label}</label>
              <input
                id={`attendance-${field.key}`}
                type="number"
                min={0}
                max={1440}
                className="input"
                value={values[field.key] as number}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.key]: Number(event.target.value) }))
                }
              />
              <span className="field-hint">{field.hint}</span>
            </div>
          ))}
        </div>

        <div className="field">
          <label htmlFor="attendance-verification">Clock-in verification</label>
          <select
            id="attendance-verification"
            className="select"
            value={values.verificationMode}
            onChange={(event) => setValues((current) => ({ ...current, verificationMode: event.target.value }))}
          >
            {Object.entries(ATTENDANCE_VERIFICATION_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <span className="field-hint">{ATTENDANCE_VERIFICATION_HELP[values.verificationMode]}</span>
        </div>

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

        <button type="submit" className="button" disabled={busy} style={{ width: "fit-content" }}>
          {busy ? "Saving…" : "Save attendance rules"}
        </button>
      </div>
    </form>
  );
}
