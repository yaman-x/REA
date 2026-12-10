import Link from "next/link";

export default function NotFound() {
  return (
    <div className="auth-page">
      <div className="auth-card center">
        <p className="tiny faint strong" style={{ letterSpacing: "0.12em", textTransform: "uppercase" }}>
          404
        </p>
        <h1 className="auth-title" style={{ marginTop: 6 }}>
          We could not find that page
        </h1>
        <p className="auth-subtitle">
          The link may be out of date, or the item may belong to a different account.
        </p>
        <div style={{ marginTop: 20 }}>
          <Link href="/app" className="button button-block">
            Back to my dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
