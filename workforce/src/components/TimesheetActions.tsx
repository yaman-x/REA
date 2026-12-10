"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, patchJson, postJson } from "@/lib/client";

export function RecalculateButton({ payPeriodId, closed }: { payPeriodId: string; closed: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await postJson<{
        entriesCreated: number;
        entriesUpdated: number;
        entriesUnchanged: number;
        lockedSkipped: number;
        missingPunchEntries: number;
      }>("/api/manage/timesheets/recalculate", { payPeriodId });
      setMessage(
        `${result.entriesCreated} created, ${result.entriesUpdated} updated, ${result.entriesUnchanged} unchanged` +
          (result.lockedSkipped ? `, ${result.lockedSkipped} locked` : "") +
          (result.missingPunchEntries ? `, ${result.missingPunchEntries} with a missing punch` : "") +
          ".",
      );
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not recalculate.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-sm" style={{ alignItems: "flex-end" }}>
      <button
        type="button"
        className="button button-primary button-sm"
        onClick={run}
        disabled={busy || closed}
        title={closed ? "This pay period is closed." : undefined}
      >
        {busy ? "Recalculating…" : "Recalculate from attendance"}
      </button>
      {message ? (
        <p className="tiny muted" role="status" style={{ maxWidth: 340, textAlign: "right" }}>
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="tiny" role="alert" style={{ maxWidth: 340, textAlign: "right", color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
    </div>
  );
}

export function PeriodStatusButton({
  payPeriodId,
  status,
}: {
  payPeriodId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = status === "OPEN" ? "CLOSED" : "OPEN";

  async function toggle() {
    if (next === "CLOSED" && !window.confirm("Close this pay period? Recalculation and edits stop until it is reopened.")) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await patchJson(`/api/manage/timesheets/pay-periods/${payPeriodId}`, { status: next });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not change the status.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-sm" style={{ alignItems: "flex-end" }}>
      <button type="button" className="button button-ghost button-sm" onClick={toggle} disabled={busy}>
        {busy ? "Saving…" : next === "CLOSED" ? "Close pay period" : "Reopen pay period"}
      </button>
      {error ? (
        <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
