"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

export function AttendanceCorrectionReview({ correctionId }: { correctionId: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function review(action: "approve" | "reject") {
    const confirmation =
      action === "approve"
        ? "Approve this correction? The attendance record will change and the original value stays in the audit trail."
        : "Reject this correction? The attendance record will not change.";
    if (!window.confirm(confirmation)) return;

    setBusy(action);
    setMessage(null);
    setError(null);
    try {
      const result = await postJson<{ message: string }>(
        `/api/manage/attendance/corrections/${correctionId}/review`,
        { action, note: note.trim() || null },
      );
      setMessage(result.message);
      // Keep the confirmation visible for a moment before the reviewed card
      // leaves the pending queue.
      window.setTimeout(() => router.refresh(), 1400);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to review this correction right now.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack-sm">
      <div className="field">
        <label htmlFor={`decision-${correctionId}`}>Decision note (optional)</label>
        <input
          id={`decision-${correctionId}`}
          className="input"
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Explain the decision to the employee."
        />
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button
          type="button"
          className="button button-sm"
          onClick={() => review("approve")}
          disabled={busy !== null}
        >
          {busy === "approve" ? "Applying…" : "Approve correction"}
        </button>
        <button
          type="button"
          className="button button-secondary button-sm"
          onClick={() => review("reject")}
          disabled={busy !== null}
        >
          {busy === "reject" ? "Rejecting…" : "Reject"}
        </button>
      </div>
      {message ? (
        <p className="small muted" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="small" role="alert" style={{ color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
    </div>
  );
}
