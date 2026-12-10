"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

/** Employees can flag a discrepancy. They cannot edit hours. */
export function TimesheetFlagForm({
  entryId,
  existingNote,
}: {
  entryId: string;
  existingNote?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/timesheets/${entryId}/flag`, { note });
      setOpen(false);
      setNote("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not send the flag.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="button button-ghost button-sm" onClick={() => setOpen(true)}>
        {existingNote ? "Update flag" : "Flag a discrepancy"}
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="stack-sm" style={{ marginTop: 8 }}>
      <label className="label" htmlFor={`flag-${entryId}`}>
        What looks wrong?
      </label>
      <textarea
        id={`flag-${entryId}`}
        className="input"
        rows={2}
        maxLength={500}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Example: I clocked in at 9:55 but the record shows 10:00."
        required
      />
      {error ? (
        <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="button button-primary button-sm" disabled={busy || note.trim().length < 3}>
          {busy ? "Sending…" : "Send flag"}
        </button>
        <button type="button" className="button button-ghost button-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
