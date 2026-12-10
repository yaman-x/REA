"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

export function RunNotificationJobsButton() {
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
        queue: { processed: number; delivered: number; failed: number };
        reminders: { created: number; skipped: number };
        missingClockOut: { created: number };
      }>("/api/manage/notifications/run", {});
      setMessage(
        `Queue ${result.queue.processed} (${result.queue.delivered} delivered, ${result.queue.failed} failed) · ` +
          `${result.reminders.created} reminder(s), ${result.reminders.skipped} duplicate(s) · ` +
          `${result.missingClockOut.created} missing clock-out alert(s).`,
      );
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not run the jobs.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-sm" style={{ alignItems: "flex-end" }}>
      <button type="button" className="button button-primary button-sm" onClick={run} disabled={busy}>
        {busy ? "Running…" : "Run notification jobs"}
      </button>
      {message ? (
        <p className="tiny muted" role="status" style={{ maxWidth: 420, textAlign: "right" }}>
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
    </div>
  );
}

export function RetryNotificationButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function retry() {
    setBusy(true);
    try {
      await postJson(`/api/manage/notifications/${id}/retry`, {});
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="button button-secondary button-sm" onClick={retry} disabled={busy}>
      {busy ? "Retrying…" : "Retry delivery"}
    </button>
  );
}
