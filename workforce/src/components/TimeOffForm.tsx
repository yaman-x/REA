"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon, UmbrellaIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

type TimeOffType = { id: string; name: string; color: string };

export function TimeOffForm({ types, today }: { types: TimeOffType[]; today: string }) {
  const router = useRouter();
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setSuccess(null);

    if (!typeId) {
      setError("Choose a request type.");
      return;
    }
    if (endDate < startDate) {
      setError("The end date must be on or after the start date.");
      return;
    }

    setBusy(true);
    try {
      const created = await postJson<{ id: string; typeName: string; startDate: string; endDate: string }>(
        "/api/time-off",
        { typeId, startDate, endDate, note: note.trim() || null },
      );
      setSuccess(
        `Your ${created.typeName.toLowerCase()} request for ${created.startDate}${
          created.startDate === created.endDate ? "" : ` – ${created.endDate}`
        } was submitted and is now pending approval.`,
      );
      setNote("");
      router.refresh();
    } catch (caught) {
      if (caught instanceof ApiClientError) {
        setError(caught.message);
        setFieldErrors(caught.fieldErrors ?? {});
      } else {
        setError("Unable to submit your request. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="stack" noValidate>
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

      <div className="form-grid">
        <div className="field">
          <label htmlFor="timeoff-type">Request type</label>
          <select
            id="timeoff-type"
            className="select"
            value={typeId}
            onChange={(event) => setTypeId(event.target.value)}
            required
          >
            {types.length === 0 ? <option value="">No request types available</option> : null}
            {types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>
          {fieldErrors.typeId ? <span className="field-error">{fieldErrors.typeId}</span> : null}
        </div>

        <div className="field">
          <label htmlFor="timeoff-start">Start date</label>
          <input
            id="timeoff-start"
            type="date"
            className="input"
            value={startDate}
            min={today}
            onChange={(event) => {
              setStartDate(event.target.value);
              if (event.target.value > endDate) setEndDate(event.target.value);
            }}
            required
          />
          {fieldErrors.startDate ? <span className="field-error">{fieldErrors.startDate}</span> : null}
        </div>

        <div className="field">
          <label htmlFor="timeoff-end">End date</label>
          <input
            id="timeoff-end"
            type="date"
            className="input"
            value={endDate}
            min={startDate || today}
            onChange={(event) => setEndDate(event.target.value)}
            required
          />
          {fieldErrors.endDate ? <span className="field-error">{fieldErrors.endDate}</span> : null}
        </div>

        <div className="field form-span-2">
          <label htmlFor="timeoff-note">Note for your manager (optional)</label>
          <textarea
            id="timeoff-note"
            className="textarea"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Anything your manager should know about this request?"
          />
          <span className="field-hint">{note.length}/500 characters</span>
        </div>
      </div>

      <div className="row wrap" style={{ gap: 10 }}>
        <button type="submit" className="button" disabled={busy || types.length === 0}>
          {busy ? "Submitting…" : "Submit request"}
          {!busy ? <UmbrellaIcon style={{ width: 15, height: 15 }} /> : null}
        </button>
        <span className="tiny faint">
          Requests are reviewed by your manager. You can cancel while a request is pending.
        </span>
      </div>
    </form>
  );
}
