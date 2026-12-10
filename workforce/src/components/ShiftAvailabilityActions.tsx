"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AlertIcon, CheckIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

/**
 * Save or re-check one shift against the employee's availability.
 * The manager identity and organization come from the session on the server.
 */
export function ShiftAvailabilityActions({ shiftId }: { shiftId: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "check" | "override">(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submit(override: boolean) {
    setError(null);
    setSuccess(null);
    setBusy(override ? "override" : "check");
    try {
      const result = await postJson<{ message: string; conflicts?: unknown[] }>(
        `/api/manage/shifts/${shiftId}/availability-check`,
        override ? { override: true, note: note.trim() || null } : {},
      );
      setSuccess(result.message);
      setNote("");
      router.refresh();
    } catch (caught) {
      if (caught instanceof ApiClientError) {
        const details = caught.details as { conflicts?: { message: string }[] } | undefined;
        const reasons = details?.conflicts?.map((conflict) => conflict.message).join(" ");
        setError(`${caught.message}${reasons ? ` ${reasons}` : ""}`);
      } else {
        setError("Unable to check that shift right now.");
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack-sm" style={{ marginTop: 8 }}>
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
      <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "1 1 220px", margin: 0 }}>
          <label htmlFor={`override-${shiftId}`} className="sr-only">
            Override reason
          </label>
          <input
            id={`override-${shiftId}`}
            className="input"
            placeholder="Override reason (required for overrides)"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="button button-secondary button-sm"
          disabled={busy !== null}
          onClick={() => submit(false)}
        >
          {busy === "check" ? "Checking…" : "Re-check"}
        </button>
        <button type="button" className="button button-sm" disabled={busy !== null} onClick={() => submit(true)}>
          {busy === "override" ? "Saving…" : "Override & save"}
        </button>
      </div>
    </div>
  );
}
