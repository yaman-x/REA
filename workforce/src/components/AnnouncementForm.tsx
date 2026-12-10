"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, patchJson, postJson } from "@/lib/client";

type Props = {
  locations: { id: string; name: string }[];
  announcement?: {
    id: string;
    title: string;
    body: string;
    targetType: string;
    targetValue: string | null;
    expiresAt: string | null;
  };
};

/** Create or edit an announcement. Targeting is resolved on the server. */
export function AnnouncementForm({ locations, announcement }: Props) {
  const router = useRouter();
  const [targetType, setTargetType] = useState(announcement?.targetType ?? "ALL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    const form = new FormData(event.currentTarget);
    const payload = {
      title: String(form.get("title") ?? ""),
      body: String(form.get("body") ?? ""),
      targetType,
      targetValue: targetType === "ALL" ? null : String(form.get("targetValue") ?? ""),
      expiresAt: String(form.get("expiresAt") ?? ""),
    };
    try {
      if (announcement) {
        const result = await patchJson<{ recipients?: number }>(
          `/api/manage/announcements/${announcement.id}`,
          payload,
        );
        setMessage(`Saved. ${result.recipients ?? 0} employee(s) notified.`);
      } else {
        const result = await postJson<{ recipients: number }>("/api/manage/announcements", payload);
        setMessage(`Published to ${result.recipients} employee(s).`);
        (event.target as HTMLFormElement).reset();
        setTargetType("ALL");
      }
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not save the announcement.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div className="field">
        <label className="label" htmlFor={`title-${announcement?.id ?? "new"}`}>
          Title
        </label>
        <input
          id={`title-${announcement?.id ?? "new"}`}
          name="title"
          className="input"
          maxLength={120}
          defaultValue={announcement?.title ?? ""}
          required
        />
      </div>
      <div className="field">
        <label className="label" htmlFor={`body-${announcement?.id ?? "new"}`}>
          Message
        </label>
        <textarea
          id={`body-${announcement?.id ?? "new"}`}
          name="body"
          className="input"
          rows={3}
          maxLength={2000}
          defaultValue={announcement?.body ?? ""}
          required
        />
      </div>
      <div className="grid grid-2">
        <div className="field">
          <label className="label" htmlFor={`target-${announcement?.id ?? "new"}`}>
            Audience
          </label>
          <select
            id={`target-${announcement?.id ?? "new"}`}
            className="input"
            value={targetType}
            onChange={(event) => setTargetType(event.target.value)}
          >
            <option value="ALL">Everyone in the organization</option>
            <option value="ROLE">By role</option>
            <option value="LOCATION">By location</option>
          </select>
        </div>
        {targetType === "ROLE" ? (
          <div className="field">
            <label className="label" htmlFor={`role-${announcement?.id ?? "new"}`}>
              Role
            </label>
            <select
              id={`role-${announcement?.id ?? "new"}`}
              name="targetValue"
              className="input"
              defaultValue={announcement?.targetValue ?? "EMPLOYEE"}
            >
              <option value="EMPLOYEE">Employees</option>
              <option value="MANAGER">Managers</option>
              <option value="ADMIN">Admins</option>
            </select>
          </div>
        ) : null}
        {targetType === "LOCATION" ? (
          <div className="field">
            <label className="label" htmlFor={`location-${announcement?.id ?? "new"}`}>
              Location
            </label>
            <select
              id={`location-${announcement?.id ?? "new"}`}
              name="targetValue"
              className="input"
              defaultValue={announcement?.targetValue ?? ""}
              required
            >
              <option value="">Choose a location</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="field">
          <label className="label" htmlFor={`expires-${announcement?.id ?? "new"}`}>
            Expires (optional)
          </label>
          <input
            id={`expires-${announcement?.id ?? "new"}`}
            name="expiresAt"
            type="date"
            className="input"
            defaultValue={announcement?.expiresAt ?? ""}
          />
        </div>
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

      <div>
        <button type="submit" className="button button-primary button-sm" disabled={busy}>
          {busy ? "Saving…" : announcement ? "Save changes" : "Publish announcement"}
        </button>
      </div>
    </form>
  );
}
