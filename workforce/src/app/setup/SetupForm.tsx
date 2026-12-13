"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { AlertIcon } from "@/components/icons";
import { ApiClientError, postJson } from "@/lib/client";

const MIN_PASSWORD_LENGTH = 12;

type Created = { email: string; organization: string; location: string };

export function SetupForm() {
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);

  const ready = Boolean(token && name && email && password && confirm);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`);
      return;
    }
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    if (name.trim().split(/\s+/).filter(Boolean).length < 2) {
      setError('Enter a first name and a last name, for example "Maya Chen".');
      return;
    }

    setBusy(true);
    try {
      const result = await postJson<Created>("/api/setup", { token, name, email, password });
      setCreated(result);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Unable to create the account.");
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div className="stack">
        <div className="alert alert-success" role="status">
          <span>
            The admin account <strong>{created.email}</strong> exists in {created.organization} (
            {created.location}). Sign in with the password you just typed.
          </span>
        </div>
        <Link className="button button-block" href="/login">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="stack" noValidate>
      {error ? (
        <div className="alert alert-danger" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="field">
        <label htmlFor="token">Setup token</label>
        <input
          id="token"
          name="token"
          className="input"
          type="password"
          autoComplete="off"
          required
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="The BOOTSTRAP_TOKEN value from Render"
        />
      </div>

      <div className="field">
        <label htmlFor="name">Your full name</label>
        <input
          id="name"
          name="name"
          className="input"
          type="text"
          autoComplete="name"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Maya Chen"
        />
      </div>

      <div className="field">
        <label htmlFor="email">Work email</label>
        <input
          id="email"
          name="email"
          className="input"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
        />
      </div>

      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          className="input"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
        />
      </div>

      <div className="field">
        <label htmlFor="confirm">Type the password again</label>
        <input
          id="confirm"
          name="confirm"
          className="input"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          placeholder="••••••••"
        />
      </div>

      <button type="submit" className="button button-block" disabled={busy || !ready}>
        {busy ? "Creating the account…" : "Create the admin account"}
      </button>
    </form>
  );
}
