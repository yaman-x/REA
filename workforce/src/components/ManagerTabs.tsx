"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/app/manage", label: "Overview" },
  { href: "/app/manage/attendance", label: "Attendance" },
  { href: "/app/manage/timesheets", label: "Timesheets" },
  { href: "/app/manage/announcements", label: "Announcements" },
  { href: "/app/manage/swaps", label: "Shift swaps" },
  { href: "/app/manage/time-off", label: "Time-off queue" },
  { href: "/app/manage/availability", label: "Availability" },
  { href: "/app/manage/settings", label: "Rules" },
];

export function ManagerTabs() {
  const pathname = usePathname() || "/app/manage";

  return (
    <div className="tabs" role="navigation" aria-label="Manager sections">
      {TABS.map((tab) => {
        const active =
          tab.href === "/app/manage" ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link key={tab.href} href={tab.href} className="tab" aria-current={active ? "page" : undefined}>
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
