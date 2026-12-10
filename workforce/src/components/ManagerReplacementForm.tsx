"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

type ShiftOption = {
  id: string;
  label: string;
};

type Eligible = {
  id: string;
  name: string;
  positionName: string | null;
  locationName: string | null;
};

export function ManagerReplacementForm({ shifts }: { shifts: ShiftOption[] }) {
  const router = useRouter();
  const [shiftId, setShiftId] = useState("");
  const [replacementEmployeeId, setReplacementEmployeeId] = useState("");
  const [note, setNote] = useState("");
  const [options, setOptions] = useState<Eligible[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!shiftId) {
      setOptions([]);
      setReplacementEmployeeId("");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/manage/swaps/eligible?shiftId=${encodeURIComponent(shiftId)}`)
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || payload.ok === false) {
          throw new Error(payload?.error?.message ?? "Unable to load eligible employees.");
        }
        return payload.data as { colleagues: Eligible[] };
      })
      .then((data) => {
        if (!cancelled) setOptions(data.colleagues ?? []);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Unable to load eligible employees.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shiftId]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await postJson<{ message: string }>("/api/manage/swaps/replace", {
        shiftId,
        replacementEmployeeId,
        note: note.trim() || null,
      });
      setSuccess(result.message);
      setShiftId("");
      setReplacementEmployeeId("");
      setNote("");
      setOptions([]);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to replace that shift.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Manager-assisted replacement</h2>
          <p className="card-subtitle">Pick a published shift, then a replacement who passes the same checks.</p>
        </div>
      </div>
      <div className="card-body stack-sm">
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
          <label htmlFor="replacement-shift">Shift to cover</label>
          <select
            id="replacement-shift"
            className="select"
            value={shiftId}
            onChange={(event) => setShiftId(event.target.value)}
            required
          >
            <option value="">Choose a shift</option>
            {shifts.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="replacement-employee">Replacement employee</label>
          <select
            id="replacement-employee"
            className="select"
            value={replacementEmployeeId}
            onChange={(event) => setReplacementEmployeeId(event.target.value)}
            disabled={!shiftId || loading}
            required
          >
            <option value="">
              {loading ? "Checking eligible employees…" : options.length === 0 ? "No eligible employee" : "Choose an employee"}
            </option>
            {options.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
                {row.positionName ? ` · ${row.positionName}` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="replacement-note">Reason (optional)</label>
          <textarea
            id="replacement-note"
            className="textarea"
            rows={2}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Why this employee is covering the shift."
          />
        </div>

        <button
          type="submit"
          className="button"
          disabled={busy || !shiftId || !replacementEmployeeId}
          style={{ width: "fit-content" }}
        >
          {busy ? "Applying…" : "Assign replacement"}
        </button>
      </div>
    </form>
  );
}
