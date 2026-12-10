"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactElement, SVGProps } from "react";

import { BellIcon, CalendarIcon, HomeIcon, UmbrellaIcon, UserIcon } from "@/components/icons";
import { BOTTOM_TABS, isActivePath } from "@/lib/nav";

const ICONS: Record<string, (props: SVGProps<SVGSVGElement>) => ReactElement> = {
  home: HomeIcon,
  calendar: CalendarIcon,
  umbrella: UmbrellaIcon,
  bell: BellIcon,
  user: UserIcon,
};

export function MobileTabBar({ unread }: { unread: number }) {
  const pathname = usePathname() || "/app";

  return (
    <nav className="bottom-nav" aria-label="Primary mobile navigation">
      {BOTTOM_TABS.map((tab) => {
        const Icon = ICONS[tab.icon];
        const active = isActivePath(pathname, tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className="tab-link"
            aria-current={active ? "page" : undefined}
          >
            <span style={{ position: "relative", display: "inline-flex" }}>
              <Icon />
              {tab.href === "/app/notifications" && unread > 0 ? (
                <span className="unread-dot" style={{ top: -6, right: -10 }}>
                  {unread > 9 ? "9+" : unread}
                </span>
              ) : null}
            </span>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
