import Link from "next/link";
import type { ReactNode } from "react";

import { BellIcon, MapPinIcon } from "@/components/icons";
import { LogoutButton } from "@/components/LogoutButton";
import { MobileMenu } from "@/components/MobileMenu";
import { MobileTabBar } from "@/components/MobileTabBar";
import { NavLinks } from "@/components/NavLinks";
import { employeeDisplayName, employeeInitials, isManagerRole, type EmployeeSession } from "@/lib/auth";

export function AppShell({
  session,
  unread,
  children,
}: {
  session: EmployeeSession;
  unread: number;
  children: ReactNode;
}) {
  const { employee } = session;
  const name = employeeDisplayName(employee);
  const role = employee.position?.name ?? "Team member";
  const location = employee.primaryLocation?.name ?? "No location assigned";
  const manager = isManagerRole(session.user.role);

  return (
    <div className="app-shell">
      <header className="app-header">
        <MobileMenu unread={unread} isManager={manager} />

        <Link href="/app" className="brand" aria-label="REA Workforce home">
          <span className="brand-mark" aria-hidden>
            RW
          </span>
          <span className="brand-text">
            REA Workforce
            <small>{session.organizationName}</small>
          </span>
        </Link>

        <div className="header-spacer" />

        <div className="header-actions">
          <Link
            href="/app/notifications"
            className="icon-button"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          >
            <BellIcon />
            {unread > 0 ? <span className="unread-dot">{unread > 9 ? "9+" : unread}</span> : null}
          </Link>
          <Link href="/app/profile" className="avatar" aria-label="Open my profile" title={name}>
            {employeeInitials(employee)}
          </Link>
        </div>
      </header>

      <aside className="side-nav">
        <NavLinks unread={unread} isManager={manager} />

        <div style={{ marginTop: "auto", paddingTop: 20 }}>
          <div
            className="row"
            style={{
              padding: "12px",
              borderRadius: "var(--radius)",
              background: "var(--surface-muted)",
              gap: 10,
            }}
          >
            <span className="avatar avatar-sm">{employeeInitials(employee)}</span>
            <div style={{ minWidth: 0 }}>
              <p className="small strong" style={{ lineHeight: 1.25 }}>
                {name}
              </p>
              <p className="tiny muted" style={{ lineHeight: 1.4 }}>
                {role}
              </p>
            </div>
          </div>
          <p className="tiny faint row" style={{ margin: "10px 4px 8px", gap: 5 }}>
            <MapPinIcon style={{ width: 13, height: 13 }} />
            {location}
          </p>
          <LogoutButton block />
        </div>
      </aside>

      <div className="app-body">
        <main className="app-main">{children}</main>
      </div>

      <MobileTabBar unread={unread} />
    </div>
  );
}
