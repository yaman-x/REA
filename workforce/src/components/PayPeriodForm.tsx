"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

/** Create a pay period. Dates are inclusive. */
export function PayPeriodForm() {
  const router = useRouter();
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postJson("/api/manage/timesheets/pay-periods", { startDate, endDate });
      setStartDate("");
      setEndDate("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not create the pay period.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack-sm">
      <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="period-start">
            Start
          </label>
          <input
            id="period-start"
            type="date"
            className="input"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            required
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="period-end">
            End
          </label>
          <input
            id="period-end"
            type="date"
            className="input"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            required
          />
        </div>
        <button type="submit" className="button button-secondary button-sm" disabled={busy}>
          {busy ? "Creating…" : "Create pay period"}
        </button>
      </div>
      {error ? (
        <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
    </form>
  );
}
