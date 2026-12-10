"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/icons";
import { ApiClientError, patchJson } from "@/lib/client";
import { DISPLAY_TIMEZONES } from "@/lib/domain";

export function ProfileForm({
  phone,
  email,
  displayTimezone,
  locationTimezone,
}: {
  phone: string | null;
  email: string | null;
  displayTimezone: string | null;
  locationTimezone: string;
}) {
  const router = useRouter();
  const [phoneValue, setPhoneValue] = useState(phone ?? "");
  const [emailValue, setEmailValue] = useState(email ?? "");
  const [timezoneValue, setTimezoneValue] = useState(displayTimezone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const timezoneOptions = Array.from(
    new Set([
      ...DISPLAY_TIMEZONES,
      ...(displayTimezone ? [displayTimezone] : []),
      locationTimezone,
    ]),
  );

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await patchJson<{ message: string }>("/api/profile", {
        phone: phoneValue.trim() || null,
        email: emailValue.trim() || null,
        displayTimezone: timezoneValue || null,
      });
      setSuccess(result.message);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to save your profile.");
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
          <label htmlFor="profile-phone">Phone</label>
          <input
            id="profile-phone"
            className="input"
            type="tel"
            inputMode="tel"
            value={phoneValue}
            onChange={(event) => setPhoneValue(event.target.value)}
            placeholder="+1 (555) 000-0000"
            maxLength={40}
          />
        </div>

        <div className="field">
          <label htmlFor="profile-email">Contact email</label>
          <input
            id="profile-email"
            className="input"
            type="email"
            inputMode="email"
            value={emailValue}
            onChange={(event) => setEmailValue(event.target.value)}
            placeholder="you@example.com"
            maxLength={200}
          />
          <span className="field-hint">Used for contact only; it does not change your sign-in address.</span>
        </div>

        <div className="field form-span-2">
          <label htmlFor="profile-timezone">Display time zone (optional)</label>
          <select
            id="profile-timezone"
            className="select"
            value={timezoneValue}
            onChange={(event) => setTimezoneValue(event.target.value)}
          >
            <option value="">Use my location&apos;s time zone ({locationTimezone})</option>
            {timezoneOptions.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replace(/_/g, " ")}
              </option>
            ))}
          </select>
          <span className="field-hint">
            Shift times are stored as absolute instants, so changing this never changes when you actually work.
          </span>
        </div>
      </div>

      <button type="submit" className="button" disabled={busy} style={{ width: "fit-content" }}>
        {busy ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}
