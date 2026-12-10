"use client";

import { useEffect, useState } from "react";

function format(diffMs: number): string {
  const totalMinutes = Math.max(0, Math.round(diffMs / 60000));
  if (totalMinutes < 1) return "less than a minute";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/**
 * Counts down to `startAt` and tracks the shift window. The target instants are
 * absolute ISO timestamps produced by the scheduling engine, so the result is
 * identical in every timezone the employee might open the app in.
 */
export function ShiftCountdown({
  startAt,
  endAt,
  startsLabel,
  activeLabel,
}: {
  startAt: string;
  endAt: string;
  startsLabel: string;
  activeLabel: string;
}) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (now === null) {
    return (
      <span className="countdown" aria-live="polite">
        <span className="countdown-dot" />
        {startsLabel}
      </span>
    );
  }

  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();

  if (now >= start && now < end) {
    return (
      <span className="countdown countdown-live" aria-live="polite">
        <span className="countdown-dot" />
        {activeLabel}
      </span>
    );
  }

  if (now >= end) {
    return (
      <span className="countdown" aria-live="polite">
        Shift finished
      </span>
    );
  }

  return (
    <span className="countdown" aria-live="polite">
      <span className="countdown-dot" />
      {startsLabel} {format(start - now)}
    </span>
  );
}
