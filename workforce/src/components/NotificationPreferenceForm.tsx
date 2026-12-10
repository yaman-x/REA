"use client";

import { useState } from "react";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, patchJson } from "@/lib/client";

type Row = { type: string; label: string; inAppEnabled: boolean; critical: boolean };

export function NotificationPreferenceForm({ initial }: { initial: Row[] }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(type: string, enabled: boolean) {
    setBusy(type);
    setError(null);
    try {
      await patchJson("/api/notifications/preferences", { type, enabled });
      setRows((current) => current.map((row) => (row.type === type ? { ...row, inAppEnabled: enabled } : row)));
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not save the preference.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {error ? (
        <p className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          <AlertIcon style={{ width: 12, height: 12, verticalAlign: "-2px" }} /> {error}
        </p>
      ) : null}

      <div className="stack-sm">
        {rows.map((row) => (
          <div
            key={row.type}
            className="row-between"
            style={{ borderBottom: "1px solid var(--border)", padding: "10px 0", gap: 16 }}
          >
            <div>
              <p className="card-title" style={{ fontSize: 14 }}>
                {row.label}
              </p>
              <p className="tiny muted">
                {row.critical
                  ? "Required: this update is tied to an action you must see."
                  : "Optional: you can turn this off. The notification is not created at all."}
              </p>
            </div>
            <label className="row" style={{ gap: 8, whiteSpace: "nowrap" }}>
              <input
                type="checkbox"
                checked={row.inAppEnabled}
                disabled={row.critical || busy === row.type}
                onChange={(event) => toggle(row.type, event.target.checked)}
              />
              <span className="tiny">{row.critical ? "Always on" : row.inAppEnabled ? "On" : "Off"}</span>
            </label>
          </div>
        ))}
      </div>
    </div>
  );
}
