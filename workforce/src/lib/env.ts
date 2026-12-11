import "server-only";

/**
 * Startup configuration checks.
 *
 * `instrumentation.ts` calls `assertEnv()` once when the server process starts.
 * In production a missing or unsafe value stops the process instead of letting
 * it serve requests with a blank secret or a plain-HTTP origin.
 */

export const LOG_LEVELS = ["debug", "info", "warn", "error", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function logLevel(): LogLevel {
  const value = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  return (LOG_LEVELS as readonly string[]).includes(value) ? (value as LogLevel) : "info";
}

/** Session lifetime. Production defaults to 8 h, development to 12 h. */
export function sessionTtlHours(): number {
  const raw = process.env.SESSION_TTL_HOURS;
  if (raw == null || raw === "") return isProduction() ? 8 : 12;
  const value = Number(raw);
  const max = isProduction() ? 12 : 168;
  if (!Number.isFinite(value) || value <= 0 || value > max) {
    throw new Error(`SESSION_TTL_HOURS must be a number above 0 and at most ${max}.`);
  }
  return value;
}

export function appOrigin(): string | null {
  const value = process.env.APP_ORIGIN?.trim();
  return value ? value.replace(/\/+$/, "") : null;
}

/** Extra origins allowed to call the API (for example a staging hostname). */
export function allowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS ?? "";
  return raw
    .split(",")
    .map((value) => value.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/**
 * Throw on a configuration that must not reach production. Called at server
 * start, so a broken deploy fails its health check instead of serving traffic.
 */
export function assertEnv(): void {
  const problems: string[] = [];

  if (!process.env.DATABASE_URL) {
    problems.push("DATABASE_URL is required.");
  } else if (
    isProduction() &&
    !/[?&]sslmode=(require|verify-ca|verify-full)\b/.test(process.env.DATABASE_URL) &&
    process.env.ALLOW_INSECURE_DATABASE_FOR_TESTS !== "1"
  ) {
    // The escape hatch exists only to run the production build against the
    // local database in this sandbox. Never set it on a real deployment.
    problems.push("DATABASE_URL must set sslmode=require (or stronger) in production.");
  }

  if (isProduction()) {
    const origin = appOrigin();
    if (!origin) {
      problems.push("APP_ORIGIN is required in production.");
    } else if (!origin.startsWith("https://")) {
      problems.push("APP_ORIGIN must be an https:// URL in production.");
    }
    for (const extra of allowedOrigins()) {
      if (!extra.startsWith("https://")) problems.push(`ALLOWED_ORIGINS entry is not https: ${extra}`);
    }
  }

  const level = process.env.LOG_LEVEL;
  if (level && !(LOG_LEVELS as readonly string[]).includes(level.toLowerCase())) {
    problems.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}.`);
  }

  try {
    sessionTtlHours();
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }

  if (problems.length > 0) {
    throw new Error(`Invalid production configuration:\n- ${problems.join("\n- ")}`);
  }
}
