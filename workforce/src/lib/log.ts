import { randomUUID } from "node:crypto";

import { logLevel, type LogLevel } from "@/lib/env";

const RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** Accept a caller's request id when it looks safe, otherwise make one. */
export function requestIdFrom(request: Request | null): string {
  const incoming = request?.headers.get("x-request-id");
  if (incoming && REQUEST_ID_RE.test(incoming)) return incoming;
  return randomUUID();
}

/**
 * One JSON object per line. Fields are chosen by the caller: never pass a
 * request body, email, token or cookie value here.
 */
export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  if (RANK[level] < RANK[logLevel()]) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
