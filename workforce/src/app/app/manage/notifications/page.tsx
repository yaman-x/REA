import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/EmptyState";
import { ManagerTabs } from "@/components/ManagerTabs";
import { RunNotificationJobsButton, RetryNotificationButton } from "@/components/NotificationHealthActions";
import { BellIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { getNotificationFailures } from "@/lib/notifications";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "Notification health" };

export default async function NotificationHealthPage() {
  const session = await requireManager("/app/manage/notifications");
  const data = await getNotificationFailures(session);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Notification health</h1>
          <p className="page-subtitle">
            Delivery failures stay visible here. Run the worker or retry one message.
          </p>
        </div>
        <RunNotificationJobsButton />
      </div>

      <ManagerTabs />

      <div className="stat-grid">
        <div className="stat">
          <p className="stat-label">Failed</p>
          <p className="stat-value">{data.rows.length}</p>
          <p className="stat-hint">after 5 delivery attempts</p>
        </div>
        <div className="stat">
          <p className="stat-label">Pending</p>
          <p className="stat-value">{data.pending}</p>
          <p className="stat-hint">queued, waiting for the worker</p>
        </div>
      </div>

      <section className="card" aria-labelledby="failures-heading">
        <div className="card-body stack">
          <div className="row-between" style={{ gap: 8 }}>
            <div>
              <h2 className="card-title" id="failures-heading">
                Failed deliveries
              </h2>
              <p className="card-subtitle">
                A failure is a write/delivery error, not “the employee has not opened the app”.
              </p>
            </div>
            <Link href="/app/manage/announcements" className="button button-ghost button-sm">
              Announcements
            </Link>
          </div>

          {data.rows.length === 0 ? (
            <EmptyState
              icon={<BellIcon />}
              title="No failed deliveries"
              text="The in-app channel is healthy. Reminder jobs still run from the worker script."
            />
          ) : (
            <div className="stack-sm">
              {data.rows.map((row) => (
                <div
                  key={row.id}
                  className="stack-sm"
                  style={{ borderBottom: "1px solid var(--border)", paddingBottom: 10 }}
                >
                  <div className="row-between" style={{ gap: 8 }}>
                    <p className="card-title" style={{ fontSize: 14 }}>
                      {row.title} · {row.employee.firstName} {row.employee.lastName}
                    </p>
                    <span className="badge badge-danger">{row.attempts} attempts</span>
                  </div>
                  <p className="tiny">{row.lastError ?? "Unknown delivery error."}</p>
                  <p className="tiny muted">
                    {row.type} · created {formatDateTime(row.createdAt, session.timezone)}
                  </p>
                  <details>
                    <summary className="tiny muted" style={{ cursor: "pointer" }}>
                      Attempt log
                    </summary>
                    <div className="stack-sm" style={{ marginTop: 6 }}>
                      {row.deliveryLog.map((entry) => (
                        <p key={`${row.id}-${entry.attemptNumber}`} className="tiny muted">
                          #{entry.attemptNumber} {entry.status} ·{" "}
                          {formatDateTime(entry.attemptedAt, session.timezone)}
                          {entry.errorMessage ? ` · ${entry.errorMessage}` : ""}
                        </p>
                      ))}
                    </div>
                  </details>
                  <div>
                    <RetryNotificationButton id={row.id} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
