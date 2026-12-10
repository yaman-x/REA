"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon, SwapIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";
import { SWAP_TYPES } from "@/lib/domain";

type ExchangeShift = {
  id: string;
  businessDate: string;
  startAt: string;
  endAt: string;
  timezone: string;
  locationName: string;
};

type Colleague = {
  id: string;
  name: string;
  positionName: string | null;
  locationName: string | null;
  exchangeShifts: ExchangeShift[];
};

type Props = {
  shift: {
    id: string;
    businessDate: string;
    startAt: string;
    endAt: string;
    timezone: string;
    locationName: string;
    positionName: string | null;
    departmentName: string | null;
  };
  colleagues: Colleague[];
  dateLabel: string;
  timeLabel: string;
};

export function SwapRequestForm({ shift, colleagues, dateLabel, timeLabel }: Props) {
  const [requestType, setRequestType] = useState<string>(
    colleagues.some((row) => row.exchangeShifts.length > 0)
      ? SWAP_TYPES.DIRECT_EXCHANGE
      : SWAP_TYPES.GIVE_AWAY,
  );
  const [colleagueId, setColleagueId] = useState("");
  const [exchangeShiftId, setExchangeShiftId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<{ code: string; message: string }[]>([]);

  const colleague = useMemo(
    () => colleagues.find((row) => row.id === colleagueId) ?? null,
    [colleagues, colleagueId],
  );

  const directCandidates = colleagues.filter((row) => row.exchangeShifts.length > 0);

  function changeType(value: string) {
    setRequestType(value);
    setColleagueId("");
    setExchangeShiftId("");
    setError(null);
    setConflicts([]);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setConflicts([]);
    setSuccess(null);
    try {
      const result = await postJson<{ message: string; id: string }>("/api/swaps", {
        shiftId: shift.id,
        requestType,
        replacementEmployeeId: colleagueId || null,
        exchangeShiftId: requestType === SWAP_TYPES.DIRECT_EXCHANGE ? exchangeShiftId : null,
        note: note.trim() || null,
      });
      // Do not refresh: the shift now has an open request, so the server page
      // would replace this success state with "shift not available".
      setSuccess(result.message);
    } catch (caught) {
      if (caught instanceof ApiClientError) {
        setError(caught.message);
        const details = caught.details as
          | { conflicts?: { code: string; message: string }[] }
          | undefined;
        setConflicts(details?.conflicts ?? []);
      } else {
        setError("Unable to send the request right now.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (success) {
    return (
      <div className="card">
        <div className="card-body stack">
          <div className="alert alert-success" role="status">
            <CheckIcon />
            <span>{success}</span>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <Link href="/app/swaps" className="button">
              View my swap requests
            </Link>
            <Link href="/app/schedule" className="button button-secondary">
              Back to schedule
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="card">
      <div className="card-body stack">
        <div>
          <p className="card-title">Review the shift you are offering</p>
          <p className="card-subtitle">
            {dateLabel} · {timeLabel} · {shift.locationName}
            {shift.positionName ? ` · ${shift.positionName}` : ""}
            {shift.departmentName ? ` · ${shift.departmentName}` : ""}
          </p>
        </div>

        <div className="field">
          <label htmlFor="swap-type">What do you want to do?</label>
          <select
            id="swap-type"
            className="select"
            value={requestType}
            onChange={(event) => changeType(event.target.value)}
          >
            <option value={SWAP_TYPES.GIVE_AWAY}>Give away this shift</option>
            <option value={SWAP_TYPES.DIRECT_EXCHANGE} disabled={directCandidates.length === 0}>
              Exchange it for a colleague&apos;s shift
            </option>
          </select>
          <span className="field-hint">
            {requestType === SWAP_TYPES.DIRECT_EXCHANGE
              ? "Both shifts change hands only after a manager approves."
              : "You can name a colleague or leave the offer open to eligible colleagues."}
          </span>
        </div>

        <div className="field">
          <label htmlFor="swap-colleague">
            {requestType === SWAP_TYPES.DIRECT_EXCHANGE ? "Colleague" : "Colleague (optional)"}
          </label>
          <select
            id="swap-colleague"
            className="select"
            value={colleagueId}
            onChange={(event) => {
              setColleagueId(event.target.value);
              setExchangeShiftId("");
            }}
          >
            <option value="">
              {requestType === SWAP_TYPES.DIRECT_EXCHANGE
                ? "Choose a colleague"
                : "Open to eligible colleagues"}
            </option>
            {(requestType === SWAP_TYPES.DIRECT_EXCHANGE ? directCandidates : colleagues).map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
                {row.positionName ? ` · ${row.positionName}` : ""}
                {row.locationName ? ` · ${row.locationName}` : ""}
              </option>
            ))}
          </select>
          <span className="field-hint">
            Only colleagues who pass location, position, department and availability checks are listed.
          </span>
        </div>

        {requestType === SWAP_TYPES.DIRECT_EXCHANGE ? (
          <div className="field">
            <label htmlFor="swap-exchange-shift">Shift you want in return</label>
            <select
              id="swap-exchange-shift"
              className="select"
              value={exchangeShiftId}
              onChange={(event) => setExchangeShiftId(event.target.value)}
              required
            >
              <option value="">Choose a shift</option>
              {(colleague?.exchangeShifts ?? []).map((row) => (
                <option key={row.id} value={row.id}>
                  {row.businessDate} · {row.locationName}
                </option>
              ))}
            </select>
            {colleague && colleague.exchangeShifts.length === 0 ? (
              <span className="field-hint">This colleague has no shift that you can take in return.</span>
            ) : null}
          </div>
        ) : null}

        <div className="field">
          <label htmlFor="swap-message">Message (optional)</label>
          <textarea
            id="swap-message"
            className="textarea"
            maxLength={500}
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Add context for your colleague and manager."
          />
        </div>

        {error ? (
          <div className="alert alert-danger" role="alert">
            <AlertIcon />
            <div>
              <p className="strong small">{error}</p>
              {conflicts.length > 0 ? (
                <ul className="small" style={{ margin: "6px 0 0 18px" }}>
                  {conflicts.map((item, index) => (
                    <li key={`${item.code}-${index}`}>{item.message}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="alert">
          <AlertIcon />
          <span>
            The server checks availability, existing shifts, rest periods, weekly hours, position and location
            before it saves the request. A manager approves the final reassignment.
          </span>
        </div>

        <button
          type="submit"
          className="button"
          disabled={
            busy ||
            (requestType === SWAP_TYPES.DIRECT_EXCHANGE && (!colleagueId || !exchangeShiftId))
          }
          style={{ width: "fit-content" }}
        >
          <SwapIcon style={{ width: 15, height: 15 }} />
          {busy ? "Sending…" : "Send swap request"}
        </button>
      </div>
    </form>
  );
}
