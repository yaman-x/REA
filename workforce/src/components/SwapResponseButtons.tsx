"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

export function SwapResponseButtons({
  id,
  mode = "received",
}: {
  id: string;
  mode?: "received" | "open";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function respond(action: "accept" | "decline") {
    const confirmation =
      action === "accept"
        ? "Accept this swap request? The server will check availability, overlap, rest and eligibility. A manager still has to approve it before the schedule changes."
        : "Decline this swap request?";
    if (!window.confirm(confirmation)) return;

    setBusy(action);
    setMessage(null);
    setError(null);
    try {
      const result = await postJson<{ message: string }>(`/api/swaps/${id}/respond`, { action });
      setMessage(result.message);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to respond right now.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack-sm" style={{ alignItems: "flex-end" }}>
      <div className="row" style={{ gap: 6 }}>
        <button
          type="button"
          className="button button-sm"
          onClick={() => respond("accept")}
          disabled={busy !== null}
        >
          {busy === "accept" ? "Checking…" : mode === "open" ? "Claim shift" : "Accept"}
        </button>
        {mode === "received" ? (
          <button
            type="button"
            className="button button-secondary button-sm"
            onClick={() => respond("decline")}
            disabled={busy !== null}
          >
            {busy === "decline" ? "Declining…" : "Decline"}
          </button>
        ) : null}
      </div>
      {message ? (
        <p className="tiny muted" role="status" style={{ maxWidth: 240, textAlign: "right" }}>
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="tiny" role="alert" style={{ maxWidth: 260, textAlign: "right", color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}
    </div>
  );
}
