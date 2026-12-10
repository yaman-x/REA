"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AlertIcon, CheckIcon, CloseIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

export function SwapReviewForm({
  requestId,
  employeeName,
  invalid,
  canApprove = true,
}: {
  requestId: string;
  employeeName: string;
  invalid: boolean;
  canApprove?: boolean;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "reject">(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function review(action: "approve" | "reject") {
    const confirmation =
      action === "approve"
        ? "Approve this swap? The server will re-check availability and scheduling rules, then reassign the shift in one transaction."
        : "Reject this swap request? The schedule will not change.";
    if (!window.confirm(confirmation)) return;

    setError(null);
    setSuccess(null);
    setBusy(action);
    try {
      const result = await postJson<{ message: string }>(`/api/manage/swaps/${requestId}/review`, {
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

      {invalid ? (
        <div className="alert alert-danger">
          <AlertIcon />
          <span>This request currently fails scheduling validation. Approving it will fail and change nothing.</span>
        </div>
      ) : null}

      <div className="field">
        <label htmlFor={`swap-review-note-${requestId}`}>Decision note (optional, visible to both employees)</label>
        <textarea
          id={`swap-review-note-${requestId}`}
          className="textarea"
          rows={2}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="e.g. Approved — the replacement meets availability and rest rules."
        />
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        {canApprove ? (
          <button
            type="button"
            className="button button-sm"
            disabled={busy !== null}
            onClick={() => review("approve")}
          >
            <CheckIcon style={{ width: 15, height: 15 }} />
            {busy === "approve" ? "Approving…" : "Approve and reassign"}
          </button>
        ) : null}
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
        {employeeName} and the replacement employee are notified only after the database transaction commits.
      </p>
    </div>
  );
}
