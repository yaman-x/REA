"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AlertIcon, CheckIcon, CloseIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

export function TimeOffReviewForm({
  requestId,
  employeeName,
  startDate,
  endDate,
}: {
  requestId: string;
  employeeName: string;
  startDate: string;
  endDate: string;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "reject">(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function review(action: "approve" | "reject") {
    setError(null);
    setSuccess(null);
    setBusy(action);
    try {
      const result = await postJson<{ message: string }>(`/api/manage/time-off/${requestId}/review`, {
        action,
        note: note.trim() || null,
      });
      setSuccess(result.message);
      setNote("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to save that decision.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack-sm" style={{ marginTop: 10 }}>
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
        <label htmlFor={`review-note-${requestId}`}>Review note (optional, visible to the employee)</label>
        <textarea
          id={`review-note-${requestId}`}
          className="textarea"
          rows={2}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="e.g. Approved — please swap your Saturday shift."
        />
        <span className="field-hint">The note is saved with the decision and shown in the employee&apos;s request history.</span>
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        <button
          type="button"
          className="button button-sm"
          disabled={busy !== null}
          onClick={() => review("approve")}
        >
          <CheckIcon style={{ width: 15, height: 15 }} />
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          className="button button-danger button-sm"
          disabled={busy !== null}
          onClick={() => review("reject")}
        >
          <CloseIcon style={{ width: 15, height: 15 }} />
          {busy === "reject" ? "Rejecting…" : "Reject"}
        </button>
      </div>
      <p className="tiny faint">
        {employeeName} is notified immediately. Requests for {startDate}
        {startDate === endDate ? "" : ` – ${endDate}`} cannot be reviewed twice.
      </p>
    </div>
  );
}
