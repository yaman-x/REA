"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactElement, SVGProps } from "react";

import {
  BellIcon,
  CalendarIcon,
  ChartIcon,
  ClockIcon,
  HomeIcon,
  SwapIcon,
  UmbrellaIcon,
  UserIcon,
} from "@/components/icons";
import { isActivePath, NAV_GROUPS, navItemsFor, type NavItem } from "@/lib/nav";

const ICONS: Record<NavItem["icon"], (props: SVGProps<SVGSVGElement>) => ReactElement> = {
  home: HomeIcon,
  calendar: CalendarIcon,
  clock: ClockIcon,
  swap: SwapIcon,
  umbrella: UmbrellaIcon,
  bell: BellIcon,
  user: UserIcon,
  chart: ChartIcon,
};

export function NavLinks({ unread, isManager = false }: { unread: number; isManager?: boolean }) {
  const pathname = usePathname() || "/app";
  const items = navItemsFor(isManager);

  return (
    <nav aria-label="Employee navigation" className="stack-sm">
      {NAV_GROUPS.map((group) => {
        const groupItems = items.filter((item) => item.group === group.key);
        if (!groupItems.length) return null;
        return (
          <div key={group.key}>
            <p className="nav-section-label">{group.label}</p>
            {groupItems.map((item) => {
              const Icon = ICONS[item.icon];
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="nav-link"
                  aria-current={active ? "page" : undefined}
                >
                  <Icon />
                  <span>{item.label}</span>
                  {item.href === "/app/notifications" && unread > 0 ? (
                    <span className="nav-badge" aria-label={`${unread} unread notifications`}>
                      {unread > 9 ? "9+" : unread}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
