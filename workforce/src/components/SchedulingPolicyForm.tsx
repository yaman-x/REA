"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/icons";
import { ApiClientError, patchJson } from "@/lib/client";
import {
  AVAILABILITY_ENFORCEMENT,
  AVAILABILITY_ENFORCEMENT_HELP,
  AVAILABILITY_ENFORCEMENT_LABELS,
} from "@/lib/domain";

export type SchedulingPolicyValues = {
  availabilityEnforcement: string;
  allowOverride: boolean;
  requireOverrideNote: boolean;
  timeOffBlocksAssignment: boolean;
  minimumStaffPerDay: number;
  minimumRestMinutes: number;
  maxWeeklyMinutes: number;
};

export function SchedulingPolicyForm({ policy }: { policy: SchedulingPolicyValues }) {
  const router = useRouter();
  const [values, setValues] = useState(policy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function update<K extends keyof SchedulingPolicyValues>(key: K, value: SchedulingPolicyValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setSuccess(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await patchJson<{ message: string }>("/api/manage/settings", values);
      setSuccess(result.message);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to save the scheduling rules.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="stack">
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

      <div className="field">
        <label htmlFor="enforcement">Availability enforcement</label>
        <select
          id="enforcement"
          className="select"
          value={values.availabilityEnforcement}
          onChange={(event) => update("availabilityEnforcement", event.target.value)}
        >
          {Object.values(AVAILABILITY_ENFORCEMENT).map((mode) => (
            <option key={mode} value={mode}>
              {AVAILABILITY_ENFORCEMENT_LABELS[mode]}
            </option>
          ))}
        </select>
        <span className="field-hint">{AVAILABILITY_ENFORCEMENT_HELP[values.availabilityEnforcement]}</span>
      </div>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={values.allowOverride}
          onChange={(event) => update("allowOverride", event.target.checked)}
        />
        <span>
          <span className="strong small">Allow manager overrides</span>
          <span className="field-hint">A manager can save a conflicting assignment with a recorded reason.</span>
        </span>
      </label>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={values.requireOverrideNote}
          disabled={!values.allowOverride}
          onChange={(event) => update("requireOverrideNote", event.target.checked)}
        />
        <span>
          <span className="strong small">Require an override note</span>
          <span className="field-hint">Overrides without a reason are rejected when this is on.</span>
        </span>
      </label>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={values.timeOffBlocksAssignment}
          onChange={(event) => update("timeOffBlocksAssignment", event.target.checked)}
        />
        <span>
          <span className="strong small">Approved time off blocks assignments</span>
          <span className="field-hint">An approved leave day is treated as an availability conflict.</span>
        </span>
      </label>

      <div className="field" style={{ maxWidth: 320 }}>
        <label htmlFor="minimum-rest">Minimum rest between shifts (hours)</label>
        <input
          id="minimum-rest"
          className="input"
          type="number"
          min={0}
          max={24}
          step={0.5}
          value={values.minimumRestMinutes / 60}
          onChange={(event) => update("minimumRestMinutes", Math.round(Number(event.target.value) * 60))}
        />
        <span className="field-hint">Swap approval blocks a replacement with less rest around the shift. Enter 0 to disable.</span>
      </div>

      <div className="field" style={{ maxWidth: 320 }}>
        <label htmlFor="maximum-hours">Maximum scheduled hours per week</label>
        <input
          id="maximum-hours"
          className="input"
          type="number"
          min={0}
          max={168}
          step={1}
          value={values.maxWeeklyMinutes === 0 ? 0 : Math.round(values.maxWeeklyMinutes / 60)}
          onChange={(event) => update("maxWeeklyMinutes", Math.round(Number(event.target.value) * 60))}
        />
        <span className="field-hint">Swap approval blocks a replacement above this weekly total. Enter 0 for no cap.</span>
      </div>

      <div className="field" style={{ maxWidth: 280 }}>
        <label htmlFor="minimum-staff">Minimum staff per location per day</label>
        <input
          id="minimum-staff"
          className="input"
          type="number"
          min={0}
          max={100}
          value={values.minimumStaffPerDay}
          onChange={(event) => update("minimumStaffPerDay", Number(event.target.value))}
        />
        <span className="field-hint">Days below this published headcount appear as staffing shortages.</span>
      </div>

      <button type="submit" className="button" disabled={busy} style={{ width: "fit-content" }}>
        {busy ? "Saving…" : "Save scheduling rules"}
      </button>
    </form>
  );
}
