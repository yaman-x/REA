/**
 * Runs once when the Next.js server process starts (also once per worker).
 * A bad production configuration stops startup instead of serving traffic.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` also bootstraps a server to collect page data; only the
  // running server must have the full production configuration.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { assertEnv } = await import("@/lib/env");
  assertEnv();
}
