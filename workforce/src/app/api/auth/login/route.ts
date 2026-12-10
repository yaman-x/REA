import { ApiError, jsonOk, readJsonObject, requireString, withErrorHandling } from "@/lib/api";
import { createSession, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const attempts = new Map<string, { count: number; resetAt: number }>();

/**
 * The limit counts failed sign-ins, not successful ones. A shared office IP
 * would otherwise lock a legitimate user out after eight normal sign-ins.
 */
function enforceRateLimit(key: string) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    throw new ApiError(429, "Too many sign-in attempts. Try again in a few minutes.", "rate_limited");
  }
  if (attempts.size > 5000) {
    for (const [entryKey, value] of attempts) {
      if (value.resetAt < now) attempts.delete(entryKey);
    }
  }
}

function recordFailure(key: string) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  entry.count += 1;
}

export const POST = withErrorHandling(async (request: Request) => {
  const body = await readJsonObject(request);
  const email = requireString(body.email, "Email", { max: 200 }).toLowerCase();
  const password = requireString(body.password, "Password", { max: 200 });

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local";
  enforceRateLimit(`${ip}:${email}`);

  const user = await prisma.user.findUnique({
    where: { email },
    include: { employee: { select: { id: true, status: true } } },
  });

  const passwordValid = user
    ? await verifyPassword(password, user.passwordHash)
    : await verifyPassword(password, "scrypt$deadbeef$deadbeef");

  if (!user || !passwordValid || !user.employee || user.employee.status === "TERMINATED") {
    recordFailure(`${ip}:${email}`);
    throw new ApiError(401, "Email or password is incorrect.", "invalid_credentials");
  }

  attempts.delete(`${ip}:${email}`);

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
    prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
  ]);

  await createSession(user.id, request.headers.get("user-agent"));

  return jsonOk({ redirectTo: "/app" });
});
