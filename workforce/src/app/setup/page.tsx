import type { Metadata } from "next";
import Link from "next/link";

import { prisma } from "@/lib/db";

import { SetupForm } from "./SetupForm";

/**
 * Temporary first-account page. It is safe to leave deployed: it only works
 * while BOOTSTRAP_TOKEN is set (16 characters or more) and the database has no
 * user. Delete BOOTSTRAP_TOKEN in the host dashboard to turn it off for good.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "First account setup",
  robots: { index: false, follow: false },
};

const MIN_TOKEN_LENGTH = 16;

export default async function SetupPage() {
  const token = process.env.BOOTSTRAP_TOKEN?.trim() ?? "";
  const enabled = token.length >= MIN_TOKEN_LENGTH;

  let userCount: number | null = null;
  try {
    userCount = await prisma.user.count();
  } catch {
    userCount = null;
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden>
            RW
          </span>
          <div>
            <p className="strong" style={{ fontSize: 14, lineHeight: 1.2 }}>
              REA Workforce
            </p>
            <p className="tiny muted">One-time setup</p>
          </div>
        </div>

        {userCount != null && userCount > 0 ? (
          <>
            <h1 className="auth-title">Setup is closed</h1>
            <p className="auth-subtitle">
              This database already has an account. Sign in instead, or ask another admin to reset
              your password.
            </p>
            <div style={{ marginTop: 22 }}>
              <Link className="button button-block" href="/login">
                Go to sign in
              </Link>
            </div>
          </>
        ) : !enabled ? (
          <>
            <h1 className="auth-title">Setup is turned off</h1>
            <p className="auth-subtitle">
              To create the first admin account, add an environment variable named{" "}
              <code>BOOTSTRAP_TOKEN</code> to this service in Render. Use at least{" "}
              {MIN_TOKEN_LENGTH} characters. Then reload this page.
            </p>
            <p className="tiny muted">
              Delete that variable when you are done. This page then stops working.
            </p>
          </>
        ) : (
          <>
            <h1 className="auth-title">Create the first admin</h1>
            <p className="auth-subtitle">
              This makes one organization, one location, and an admin account you can sign in with.
              It works only once.
            </p>
            <div style={{ marginTop: 22 }}>
              <SetupForm />
            </div>
            <p className="tiny muted" style={{ marginTop: 18 }}>
              Temporary page. Delete <code>BOOTSTRAP_TOKEN</code> in Render after you sign in.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
