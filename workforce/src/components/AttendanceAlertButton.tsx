"use client";

import { useState } from "react";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

export function AttendanceAlertButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const result = await postJson<{ message: string }>("/api/manage/attendance/alerts", {});
      setMessage(result.message);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to send the alerts right now.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-sm" style={{ alignItems: "flex-end" }}>
      <button type="button" className="button button-secondary button-sm" onClick={send} disabled={busy}>
        {busy ? "Sending…" : "Send exception alerts"}
      </button>
      {message ? (
        <p className="tiny muted" role="status" style={{ maxWidth: 280, textAlign: "right" }}>
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="tiny" role="alert" style={{ maxWidth: 280, textAlign: "right", color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
    </div>
  );
}
