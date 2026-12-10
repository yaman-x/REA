"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, patchJson, postJson } from "@/lib/client";

type Props = {
  entryId: string;
  status: string;
  regularMinutes: number;
  overtimeMinutes: number;
  breakMinutesDeducted: number;
  missingPunchFlag: boolean;
  periodClosed: boolean;
};

function minutesFrom(value: string): number | null {
  if (value.trim() === "") return null;
  const minutes = Number(value);
  return Number.isFinite(minutes) ? Math.round(minutes) : null;
}

/** Correct, approve, reject or reopen one timesheet entry. */
export function TimesheetReview(props: Props) {
  const router = useRouter();
  const locked = props.status === "APPROVED" || props.periodClosed;
  const [regular, setRegular] = useState(String(props.regularMinutes));
  const [overtime, setOvertime] = useState(String(props.overtimeMinutes));
  const [breakMinutes, setBreakMinutes] = useState(String(props.breakMinutesDeducted));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function reset(next: string) {
    setBusy(next);
    setError(null);
    setMessage(null);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    reset("save");
    try {
      await patchJson(`/api/manage/timesheets/${props.entryId}`, {
        regularMinutes: minutesFrom(regular),
        overtimeMinutes: minutesFrom(overtime),
        breakMinutesDeducted: minutesFrom(breakMinutes),
        reason,
      });
      setMessage("Saved. The edit is in the audit log.");
      setReason("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not save the edit.");
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    if (!window.confirm("Approve and lock this timesheet entry?")) return;
    reset("approve");
    try {
      await postJson(`/api/manage/timesheets/${props.entryId}/approve`, {});
      setMessage("Approved and locked.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not approve.");
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    reset("reject");
    try {
      await postJson(`/api/manage/timesheets/${props.entryId}/reject`, { reason });
      setMessage("Rejected. The employee was notified.");
      setReason("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not reject.");
    } finally {
      setBusy(null);
    }
  }

  async function reopen() {
    if (!window.confirm("Reopen this approved timesheet for editing?")) return;
    reset("reopen");
    try {
      await postJson(`/api/manage/timesheets/${props.entryId}/reopen`, { reason });
      setMessage("Reopened. The reason is audited.");
      setReason("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not reopen.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card" aria-labelledby="review-heading">
      <div className="card-body stack">
        <div>
          <h2 className="card-title" id="review-heading">
            Review
          </h2>
          <p className="card-subtitle">
            Edits are allowed only before approval. Every change needs a reason and is audited.
          </p>
        </div>

        {props.missingPunchFlag ? (
          <p className="inline-alert" role="status">
            <AlertIcon /> This entry has a clock-in with no clock-out. Fix the attendance record before
            approving.
          </p>
        ) : null}

        <form onSubmit={save} className="stack">
          <div className="grid grid-3">
            <div className="field">
              <label className="label" htmlFor="regular-minutes">
                Regular minutes
              </label>
              <input
                id="regular-minutes"
                className="input"
                type="number"
                min={0}
                max={1440}
                value={regular}
                onChange={(event) => setRegular(event.target.value)}
                disabled={locked}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="overtime-minutes">
                Overtime minutes
              </label>
              <input
                id="overtime-minutes"
                className="input"
                type="number"
                min={0}
                max={1440}
                value={overtime}
                onChange={(event) => setOvertime(event.target.value)}
                disabled={locked}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="break-minutes">
                Break minutes deducted
              </label>
              <input
                id="break-minutes"
                className="input"
                type="number"
                min={0}
                max={1440}
                value={breakMinutes}
                onChange={(event) => setBreakMinutes(event.target.value)}
                disabled={locked}
              />
            </div>
          </div>
          <div className="field">
            <label className="label" htmlFor="review-reason">
              Reason for the change or decision
            </label>
            <textarea
              id="review-reason"
              className="input"
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Required for edits, rejections and reopenings."
            />
          </div>

          {error ? (
            <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
              <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
            </p>
          ) : null}
          {message ? (
            <p className="tiny" role="status" style={{ color: "var(--success, #0a7f47)" }}>
              {message}
            </p>
          ) : null}

          <div className="row wrap" style={{ gap: 8 }}>
            {!locked ? (
              <>
                <button type="submit" className="button button-secondary button-sm" disabled={busy !== null}>
                  {busy === "save" ? "Saving…" : "Save correction"}
                </button>
                {props.status !== "REJECTED" ? (
                  <button
                    type="button"
                    className="button button-primary button-sm"
                    onClick={approve}
                    disabled={busy !== null || props.missingPunchFlag}
                  >
                    {busy === "approve" ? "Approving…" : "Approve and lock"}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="button button-ghost button-sm"
                  onClick={reject}
                  disabled={busy !== null || reason.trim().length < 3}
                >
                  {busy === "reject" ? "Rejecting…" : "Reject"}
                </button>
              </>
            ) : props.status === "APPROVED" && !props.periodClosed ? (
              <button
                type="button"
                className="button button-secondary button-sm"
                onClick={reopen}
                disabled={busy !== null || reason.trim().length < 3}
              >
                {busy === "reopen" ? "Reopening…" : "Reopen for correction"}
              </button>
            ) : null}
          </div>
        </form>
      </div>
    </section>
  );
}
