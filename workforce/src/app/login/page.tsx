import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth";

import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const [session, params] = await Promise.all([getSession(), searchParams]);
  const rawNext = typeof params.next === "string" ? params.next : "";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/app";

  if (session) redirect(next);

  const showDemo = process.env.NODE_ENV !== "production";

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
            <p className="tiny muted">Employee app</p>
          </div>
        </div>

        <h1 className="auth-title">Welcome back</h1>
        <p className="auth-subtitle">Sign in to see your schedule and manage your shifts.</p>

        <div style={{ marginTop: 22 }}>
          <LoginForm next={next} />
        </div>

        {showDemo ? (
          <div className="auth-demo">
            <strong>Demo employees</strong>
            <br />
            Maya Chen — <code>maya.chen@rea-demo.test</code> / <code>Employee123!</code>
            <br />
            Luis Ortega — <code>luis.ortega@rea-demo.test</code> / <code>Employee123!</code>
            <br />
            <span className="tiny">Sample data for local development only.</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
