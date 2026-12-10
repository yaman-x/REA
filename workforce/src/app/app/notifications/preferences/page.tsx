import type { Metadata } from "next";
import Link from "next/link";

import { NotificationPreferenceForm } from "@/components/NotificationPreferenceForm";
import { ArrowLeftIcon } from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { NOTIFICATION_TYPE_LABELS } from "@/lib/domain";
import { getNotificationPreferences } from "@/lib/notifications";

export const metadata: Metadata = { title: "Notification preferences" };

export default async function NotificationPreferencesPage() {
  const session = await requireEmployee("/app/notifications/preferences");
  const preferences = await getNotificationPreferences(session);
  const rows = preferences.map((row) => ({
    type: row.type,
    label: NOTIFICATION_TYPE_LABELS[row.type] ?? row.type,
    inAppEnabled: row.inAppEnabled,
    critical: row.critical,
  }));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link href="/app/notifications" className="button button-ghost button-sm" style={{ marginBottom: 8 }}>
            <ArrowLeftIcon /> Notifications
          </Link>
          <h1 className="page-title">Notification preferences</h1>
          <p className="page-subtitle">
            Choose which in-app updates you receive. Decisions and schedule changes stay on.
          </p>
        </div>
      </div>
      <section className="card">
        <div className="card-body stack">
          <p className="inline-note">
            These settings control in-app notifications only. Email and push are not enabled in this build.
          </p>
          <NotificationPreferenceForm initial={rows} />
        </div>
      </section>
    </div>
  );
}
