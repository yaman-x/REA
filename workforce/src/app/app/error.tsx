"use client";

import { useEffect } from "react";

import { AlertIcon } from "@/components/icons";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[employee app] route error", error);
  }, [error]);

  return (
    <div className="page">
      <div className="card">
        <div className="empty">
          <span className="empty-icon" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
            <AlertIcon />
          </span>
          <p className="empty-title">Something went wrong</p>
          <p className="empty-text">
            We could not load this part of your workspace. Your data is safe — try again, and contact your manager if
            the problem continues.
          </p>
          <button type="button" className="button" onClick={reset} style={{ marginTop: 8 }}>
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
