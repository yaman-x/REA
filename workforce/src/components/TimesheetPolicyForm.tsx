"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

/** Create a new overtime policy version with its own effective date. */
export function TimesheetPolicyForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    const form = new FormData(event.currentTarget);
    try {
      await postJson("/api/manage/timesheets/policies", {
        name: String(form.get("name") ?? ""),
        dailyThresholdHours: form.get("dailyThresholdHours"),
        weeklyThresholdHours: form.get("weeklyThresholdHours"),
        multiplier: form.get("multiplier"),
        roundingRule: form.get("roundingRule"),
        graceMinutes: form.get("graceMinutes"),
        breakDeductionRule: form.get("breakDeductionRule"),
        overnightBusinessDateRule: form.get("overnightBusinessDateRule"),
        gapThresholdMinutes: form.get("gapThresholdMinutes"),
        effectiveFrom: form.get("effectiveFrom"),
      });
      setMessage("Policy saved. Recalculate to apply it to open entries.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not save the policy.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div className="grid grid-2">
        <div className="field">
          <label className="label" htmlFor="policy-name">
            Policy name
          </label>
          <input id="policy-name" name="name" className="input" defaultValue="Standard overtime" required />
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-effective">
            Effective from
          </label>
          <input id="policy-effective" name="effectiveFrom" type="date" className="input" required />
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-daily">
            Daily threshold (hours, blank = none)
          </label>
          <input id="policy-daily" name="dailyThresholdHours" type="number" min={0} max={24} step="0.25" className="input" defaultValue="8" />
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-weekly">
            Weekly threshold (hours, blank = none)
          </label>
          <input id="policy-weekly" name="weeklyThresholdHours" type="number" min={0} max={168} step="0.25" className="input" defaultValue="40" />
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-multiplier">
            Overtime multiplier
          </label>
          <input id="policy-multiplier" name="multiplier" type="number" min={1} max={3} step="0.05" className="input" defaultValue="1.5" />
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-rounding">
            Rounding
          </label>
          <select id="policy-rounding" name="roundingRule" className="input" defaultValue="NEAREST_15">
            <option value="NONE">No rounding</option>
            <option value="NEAREST_5">Nearest 5 minutes</option>
            <option value="NEAREST_15">Nearest 15 minutes</option>
            <option value="NEAREST_30">Nearest 30 minutes</option>
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-grace">
            Grace before rounding (minutes)
          </label>
          <input id="policy-grace" name="graceMinutes" type="number" min={0} max={60} className="input" defaultValue="7" />
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-break">
            Break deduction
          </label>
          <select id="policy-break" name="breakDeductionRule" className="input" defaultValue="UNPAID_ONLY">
            <option value="UNPAID_ONLY">Deduct recorded unpaid breaks</option>
            <option value="SCHEDULED">Deduct the scheduled break length</option>
            <option value="NONE">Deduct nothing</option>
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-overnight">
            Overnight shift business date
          </label>
          <select id="policy-overnight" name="overnightBusinessDateRule" className="input" defaultValue="START_DATE">
            <option value="START_DATE">The day the shift started</option>
            <option value="END_DATE">The day the shift ended</option>
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="policy-gap">
            Gap alert threshold (minutes)
          </label>
          <input id="policy-gap" name="gapThresholdMinutes" type="number" min={15} max={1440} className="input" defaultValue="240" />
        </div>
      </div>

      {error ? (
        <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
      {message ? (
        <p className="tiny" role="status" style={{ color: "var(--success, #0a7f47)" }}>
          {message}
        </p>
      ) : null}

      <div>
        <button type="submit" className="button button-primary button-sm" disabled={busy}>
          {busy ? "Saving…" : "Save policy version"}
        </button>
      </div>
    </form>
  );
}
