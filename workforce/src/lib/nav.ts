export type NavItem = {
  href: string;
  label: string;
  shortLabel: string;
  icon: "home" | "calendar" | "clock" | "swap" | "umbrella" | "bell" | "user" | "chart";
  group: "work" | "requests" | "account" | "manage";
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/app", label: "Home", shortLabel: "Home", icon: "home", group: "work" },
  { href: "/app/schedule", label: "My Schedule", shortLabel: "Schedule", icon: "calendar", group: "work" },
  { href: "/app/shifts", label: "My Shifts", shortLabel: "Shifts", icon: "clock", group: "work" },
  { href: "/app/availability", label: "Availability", shortLabel: "Availability", icon: "chart", group: "work" },
  { href: "/app/time-off", label: "Time Off", shortLabel: "Time off", icon: "umbrella", group: "requests" },
  { href: "/app/swaps", label: "Shift Swaps", shortLabel: "Swaps", icon: "swap", group: "requests" },
  { href: "/app/attendance", label: "Attendance", shortLabel: "Attendance", icon: "clock", group: "requests" },
  { href: "/app/timesheets", label: "My Timesheets", shortLabel: "Timesheets", icon: "chart", group: "requests" },
  { href: "/app/notifications", label: "Notifications", shortLabel: "Alerts", icon: "bell", group: "account" },
  { href: "/app/profile", label: "My Profile", shortLabel: "Profile", icon: "user", group: "account" },
];

export const MANAGER_NAV_ITEMS: NavItem[] = [
  {
    href: "/app/manage",
    label: "Team & approvals",
    shortLabel: "Manage",
    icon: "chart",
    group: "manage",
  },
];

/** Employees never receive the manager entry in their navigation. */
export function navItemsFor(isManager: boolean): NavItem[] {
  return isManager ? [...NAV_ITEMS, ...MANAGER_NAV_ITEMS] : NAV_ITEMS;
}

export const BOTTOM_TABS = [
  { href: "/app", label: "Home", icon: "home" as const },
  { href: "/app/schedule", label: "Schedule", icon: "calendar" as const },
  { href: "/app/time-off", label: "Requests", icon: "umbrella" as const },
  { href: "/app/notifications", label: "Alerts", icon: "bell" as const },
  { href: "/app/profile", label: "Profile", icon: "user" as const },
];

export const NAV_GROUPS: { key: NavItem["group"]; label: string }[] = [
  { key: "work", label: "My work" },
  { key: "requests", label: "Requests" },
  { key: "account", label: "Account" },
  { key: "manage", label: "Management" },
];

export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/app") return pathname === "/app";
  return pathname === href || pathname.startsWith(`${href}/`);
}
