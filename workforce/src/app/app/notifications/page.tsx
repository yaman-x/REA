import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/EmptyState";
import { MarkAllReadButton, MarkReadButton } from "@/components/NotificationActions";
import {
  AlertIcon,
  BellIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  MegaphoneIcon,
  SwapIcon,
  UmbrellaIcon,
} from "@/components/icons";
import { requireEmployee } from "@/lib/auth";
import { NOTIFICATION_TYPE_LABELS, NOTIFICATION_TYPES } from "@/lib/domain";
import { getNotifications } from "@/lib/queries";
import { formatDateTime, isISODate } from "@/lib/time";

export const metadata: Metadata = { title: "Notifications" };

const PER_PAGE = 15;

function iconFor(type: string) {
  switch (type) {
    case "SHIFT_ASSIGNED":
    case "SCHEDULE_PUBLISHED":
      return <CalendarIcon />;
    case "SHIFT_CHANGED":
    case "SHIFT_CANCELLED":
      return <ClockIcon />;
    case "TIME_OFF_APPROVED":
    case "TIME_OFF_REJECTED":
      return <UmbrellaIcon />;
    case "SWAP_UPDATE":
      return <SwapIcon />;
    case "ANNOUNCEMENT":
      return <MegaphoneIcon />;
    case "ATTENDANCE":
      return <AlertIcon />;
    default:
      return <BellIcon />;
  }
}

function toneFor(type: string) {
  if (type === "TIME_OFF_APPROVED" || type === "SWAP_UPDATE") return "list-icon is-success";
  if (type === "TIME_OFF_REJECTED" || type === "SHIFT_CANCELLED") return "list-icon is-danger";
  if (type === "ATTENDANCE" || type === "SHIFT_CHANGED") return "list-icon is-warning";
  return "list-icon";
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; page?: string; type?: string; from?: string; to?: string }>;
}) {
  const session = await requireEmployee("/app/notifications");
  const params = await searchParams;

  const filter = params.filter === "unread" ? "unread" : "all";
  const requestedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 200) : 1;
  const type = params.type && params.type !== "ALL" ? params.type : undefined;
  const from = params.from && isISODate(params.from) ? params.from : undefined;
  const to = params.to && isISODate(params.to) ? params.to : undefined;

  const data = await getNotifications(session, { filter, page, perPage: PER_PAGE, type, from, to });

  const hrefFor = (nextFilter: "all" | "unread", nextPage: number) => {
    const query = new URLSearchParams();
    query.set("filter", nextFilter);
    if (nextPage > 1) query.set("page", String(nextPage));
    if (type) query.set("type", type);
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    return `/app/notifications?${query.toString()}`;
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="page-subtitle">
            {data.unread === 0 ? "You are all caught up" : `${data.unread} unread update${data.unread === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link href="/app/notifications/preferences" className="button button-secondary button-sm">
            Preferences
          </Link>
          <MarkAllReadButton disabled={data.unread === 0} />
        </div>
      </div>

      <form method="get" className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
        {filter === "unread" ? <input type="hidden" name="filter" value="unread" /> : null}
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="type">
            Type
          </label>
          <select id="type" name="type" className="input" defaultValue={type ?? "ALL"}>
            <option value="ALL">All types</option>
            {Object.values(NOTIFICATION_TYPES).map((value) => (
              <option key={value} value={value}>
                {NOTIFICATION_TYPE_LABELS[value] ?? value}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="from">
            From
          </label>
          <input id="from" name="from" type="date" className="input" defaultValue={from ?? ""} />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor="to">
            To
          </label>
          <input id="to" name="to" type="date" className="input" defaultValue={to ?? ""} />
        </div>
        <button type="submit" className="button button-primary button-sm">
          Apply
        </button>
        <Link href="/app/notifications" className="button button-ghost button-sm">
          Clear
        </Link>
      </form>

      <div className="tabs" role="tablist" aria-label="Notification filter">
        <Link href={hrefFor("all", 1)} className="tab" aria-current={filter === "all" ? "page" : undefined}>
          All
        </Link>
        <Link href={hrefFor("unread", 1)} className="tab" aria-current={filter === "unread" ? "page" : undefined}>
          Unread {data.unread > 0 ? `(${data.unread})` : ""}
        </Link>
      </div>

      {data.rows.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BellIcon />}
            title={filter === "unread" ? "No unread notifications" : "No notifications yet"}
            text={
              filter === "unread"
                ? "You have read everything. New updates will appear here."
                : "Schedule changes, request decisions and announcements will appear here."
            }
            action={filter === "unread" ? { href: hrefFor("all", 1), label: "View all notifications" } : undefined}
          />
        </div>
      ) : (
        <div className="stack-sm">
          {data.rows.map((notification) => (
            <article
              key={notification.id}
              className={`notification${notification.readAt ? "" : " is-unread"}`}
            >
              <span className={toneFor(notification.type)} aria-hidden>
                {iconFor(notification.type)}
              </span>
              <div className="list-body">
                <p className="list-title">
                  {notification.readAt ? null : <span className="unread-dot-inline" aria-label="Unread" />}
                  {notification.href ? (
                    <Link href={notification.href} className="link-underline" style={{ color: "inherit" }}>
                      {notification.title}
                    </Link>
                  ) : (
                    notification.title
                  )}
                </p>
                <p className="list-text">{notification.body}</p>
                <p className="list-meta">
                  {NOTIFICATION_TYPE_LABELS[notification.type] ?? "Update"} ·{" "}
                  {formatDateTime(notification.createdAt, session.timezone)}
                </p>
              </div>
              {notification.readAt ? (
                <span className="tiny faint" style={{ whiteSpace: "nowrap" }}>
                  Read
                </span>
              ) : (
                <MarkReadButton id={notification.id} />
              )}
            </article>
          ))}

          {data.pageCount > 1 ? (
            <div className="pagination">
              {data.page > 1 ? (
                <Link href={hrefFor(filter, data.page - 1)} className="button button-secondary button-sm">
                  <ChevronLeftIcon /> Newer
                </Link>
              ) : (
                <span />
              )}
              <span className="tiny faint">
                Page {data.page} of {data.pageCount}
              </span>
              {data.page < data.pageCount ? (
                <Link href={hrefFor(filter, data.page + 1)} className="button button-secondary button-sm">
                  Older <ChevronRightIcon />
                </Link>
              ) : (
                <span />
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
