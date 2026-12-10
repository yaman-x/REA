import Link from "next/link";
import type { ReactNode } from "react";

import { CalendarIcon } from "@/components/icons";

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon?: ReactNode;
  title: string;
  text?: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="empty">
      <span className="empty-icon">{icon ?? <CalendarIcon />}</span>
      <p className="empty-title">{title}</p>
      {text ? <p className="empty-text">{text}</p> : null}
      {action ? (
        <Link href={action.href} className="button button-secondary button-sm" style={{ marginTop: 6 }}>
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}
