import type { Metadata } from "next";
import Link from "next/link";

import { AnnouncementExpireButton } from "@/components/AnnouncementExpireButton";
import { AnnouncementForm } from "@/components/AnnouncementForm";
import { EmptyState } from "@/components/EmptyState";
import { ManagerTabs } from "@/components/ManagerTabs";
import { MegaphoneIcon } from "@/components/icons";
import { requireManager } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ROLES } from "@/lib/domain";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "Announcements" };

export default async function ManagerAnnouncementsPage() {
  const session = await requireManager("/app/manage/announcements");
  const organizationId = session.employee.organizationId;

  const [announcements, locations, failedCount] = await Promise.all([
    prisma.announcement.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.location.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.notification.count({ where: { organizationId, deliveryStatus: "FAILED" } }),
  ]);

  const locationNames = new Map(locations.map((row) => [row.id, row.name]));

  function targetLabel(targetType: string, targetValue: string | null): string {
    if (targetType === "ROLE") return `Role: ${targetValue ?? "unknown"}`;
    if (targetType === "LOCATION") return `Location: ${locationNames.get(targetValue ?? "") ?? "unknown"}`;
    return "Everyone";
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Announcements</h1>
          <p className="page-subtitle">
            Publish a message to everyone, a role or a location. The audience is resolved on the server.
          </p>
        </div>
        <Link href="/app/manage/notifications" className="button button-secondary button-sm">
          Notification health{failedCount > 0 ? ` (${failedCount} failed)` : ""}
        </Link>
      </div>

      <ManagerTabs />

      <div className="dashboard-grid">
        <section className="card" aria-labelledby="new-announcement-heading">
          <div className="card-body stack">
            <div>
              <h2 className="card-title" id="new-announcement-heading">
                New announcement
              </h2>
              <p className="card-subtitle">
                Employees with notifications turned off for announcements are skipped.
              </p>
            </div>
            <AnnouncementForm locations={locations} />
          </div>
        </section>

        <section className="card" aria-labelledby="history-heading">
          <div className="card-body stack">
            <div>
              <h2 className="card-title" id="history-heading">
                Published
              </h2>
              <p className="card-subtitle">{announcements.length} announcement(s)</p>
            </div>

            {announcements.length === 0 ? (
              <EmptyState
                icon={<MegaphoneIcon />}
                title="No announcements yet"
                text="Publish one on the left. It appears on employee dashboards and in notifications."
              />
            ) : (
              <div className="stack-sm">
                {announcements.map((announcement) => {
                  const expired = announcement.expiresAt != null && announcement.expiresAt <= new Date();
                  return (
                    <div
                      key={announcement.id}
                      className="stack-sm"
                      style={{ borderBottom: "1px solid var(--border)", paddingBottom: 10 }}
                    >
                      <div className="row-between" style={{ gap: 8 }}>
                        <p className="card-title" style={{ fontSize: 14 }}>
                          {announcement.title}
                        </p>
                        <span className={`badge ${expired ? "" : "badge-success"}`}>
                          {expired ? "Expired" : "Active"}
                        </span>
                      </div>
                      <p className="tiny">{announcement.body}</p>
                      <p className="tiny muted">
                        {targetLabel(announcement.targetType, announcement.targetValue)} ·{" "}
                        {announcement.authorName} · {formatDateTime(announcement.createdAt, session.timezone)}
                        {announcement.expiresAt
                          ? ` · expires ${announcement.expiresAt.toISOString().slice(0, 10)}`
                          : ""}
                      </p>
                      <details>
                        <summary className="button button-ghost button-sm" style={{ display: "inline-flex" }}>
                          Edit
                        </summary>
                        <div style={{ marginTop: 10 }}>
                          <AnnouncementForm
                            locations={locations}
                            announcement={{
                              id: announcement.id,
                              title: announcement.title,
                              body: announcement.body,
                              targetType: announcement.targetType,
                              targetValue: announcement.targetValue,
                              expiresAt: announcement.expiresAt
                                ? announcement.expiresAt.toISOString().slice(0, 10)
                                : null,
                            }}
                          />
                        </div>
                      </details>
                      {!expired ? <AnnouncementExpireButton id={announcement.id} /> : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      <p className="tiny muted">Roles available for targeting: {Object.values(ROLES).join(", ")}.</p>
    </div>
  );
}
