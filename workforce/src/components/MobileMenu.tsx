"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactElement, type SVGProps } from "react";

import {
  BellIcon,
  CalendarIcon,
  ChartIcon,
  ClockIcon,
  CloseIcon,
  HomeIcon,
  MenuIcon,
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

export function MobileMenu({ unread, isManager = false }: { unread: number; isManager?: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname() || "/app";
  const items = navItemsFor(isManager);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        className="icon-button menu-button"
        aria-label="Open navigation menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <MenuIcon />
      </button>

      {open ? (
        <div
          className="sheet-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div className="sheet" role="dialog" aria-modal="true" aria-label="All destinations">
            <div className="sheet-head">
              <div>
                <p className="card-title">All destinations</p>
                <p className="card-subtitle">Your workplace at a glance</p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close menu"
                onClick={() => setOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>

            <div className="stack-sm">
              {NAV_GROUPS.map((group) => (
                <div key={group.key}>
                  <p className="nav-section-label" style={{ padding: "10px 6px 4px" }}>
                    {group.label}
                  </p>
                  {items.filter((item) => item.group === group.key).map((item) => {
                    const Icon = ICONS[item.icon];
                    const active = isActivePath(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="nav-link"
                        style={{ color: active ? "var(--primary-strong)" : undefined }}
                        aria-current={active ? "page" : undefined}
                      >
                        <Icon />
                        <span>{item.label}</span>
                        {item.href === "/app/notifications" && unread > 0 ? (
                          <span className="nav-badge">{unread > 9 ? "9+" : unread}</span>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
