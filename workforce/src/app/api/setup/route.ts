import { createHash, timingSafeEqual } from "node:crypto";

import { ApiError, assert, jsonError, jsonOk, readJsonObject, requireString } from "@/lib/api";
import { hashPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logEvent, requestIdFrom } from "@/lib/log";

/**
 * Temporary, one-time first-account endpoint. It exists for the case where a
 * production database has no user and the host gives no shell access.
 *
 * Safety rules:
 * - It does nothing unless BOOTSTRAP_TOKEN is set to at least 16 characters.
 *   Deleting that variable in the host dashboard turns the endpoint off.
 * - Every call must present that token. Comparison is constant-time and failed
 *   attempts are rate limited per IP.
 * - It refuses once the database has any user, so it cannot add a second
 *   administrator or touch existing data. It deletes nothing.
 *
 * Remove `/setup` and this route once the first account exists; the guard above
 * already makes them inert.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_PASSWORD_LENGTH = 12;
const MIN_TOKEN_LENGTH = 16;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 6;

const attempts = new Map<string, { count: number; resetAt: number }>();

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Compare in constant time so a wrong token cannot be guessed byte by byte. */
function tokenMatches(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}

function setupToken(): string | null {
  const value = process.env.BOOTSTRAP_TOKEN?.trim();
  return value && value.length >= MIN_TOKEN_LENGTH ? value : null;
}

function clientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local"
  );
}

function enforceRateLimit(key: string) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    throw new ApiError(429, "Too many setup attempts. Try again in a few minutes.", "rate_limited");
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

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    throw new ApiError(
      400,
      'Enter a first name and a last name, for example "Maya Chen".',
      "validation_failed",
      { Name: "First name and last name" },
    );
  }
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function setting(name: string, fallback: string): string {
  return process.env[name]?.trim() || fallback;
}

export async function POST(request: Request): Promise<Response> {
  const requestId = requestIdFrom(request);
  const ip = clientIp(request);
  try {
    const expected = setupToken();
    if (!expected) {
      throw new ApiError(404, "Setup is turned off.", "setup_disabled");
    }

    enforceRateLimit(ip);

    const body = await readJsonObject(request);
    const providedToken = requireString(body.token, "Setup token", { max: 200 });
    if (!tokenMatches(providedToken, expected)) {
      recordFailure(ip);
      logEvent("warn", "bootstrap_admin_denied", { requestId, reason: "bad_token" });
      throw new ApiError(403, "The setup token is not correct.", "setup_token_invalid");
    }

    const email = requireString(body.email, "Email", { max: 200 }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(400, "That is not an email address.", "validation_failed", {
        Email: "Enter an email address",
      });
    }

    const name = requireString(body.name, "Name", { max: 120 });
    const { firstName, lastName } = splitName(name);

    const password = requireString(body.password, "Password", { max: 200 });
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new ApiError(
        400,
        `The password must have at least ${MIN_PASSWORD_LENGTH} characters.`,
        "validation_failed",
        { Password: `At least ${MIN_PASSWORD_LENGTH} characters` },
      );
    }

    const passwordHash = await hashPassword(password);
    const organizationName = setting("BOOTSTRAP_ORG_NAME", "My Organization");
    const organizationTimezone = setting("BOOTSTRAP_ORG_TIMEZONE", "America/New_York");
    const locationName = setting("BOOTSTRAP_LOCATION_NAME", "Main Location");

    const created = await prisma.$transaction(
      async (tx) => {
        const existingUsers = await tx.user.count();
        assert(
          existingUsers === 0,
          409,
          `This database already has ${existingUsers} user(s). Setup is closed. Sign in with an existing account.`,
          "setup_closed",
        );

        const organization =
          (await tx.organization.findFirst({ orderBy: { createdAt: "asc" } })) ??
          (await tx.organization.create({
            data: { name: organizationName, timezone: organizationTimezone },
          }));

        const location =
          (await tx.location.findFirst({
            where: { organizationId: organization.id, name: locationName },
          })) ??
          (await tx.location.create({
            data: {
              organizationId: organization.id,
              name: locationName,
              timezone: organization.timezone,
            },
          }));

        const user = await tx.user.create({
          data: {
            organizationId: organization.id,
            email,
            name: `${firstName} ${lastName}`,
            passwordHash,
            role: "ADMIN",
          },
        });

        // Sign-in requires a linked employee record. Reuse a free admin code.
        let employeeCode = "ADMIN-1";
        for (let index = 1; index < 100; index += 1) {
          const candidate = `ADMIN-${index}`;
          const taken = await tx.employee.findFirst({
            where: { organizationId: organization.id, employeeCode: candidate },
            select: { id: true },
          });
          if (!taken) {
            employeeCode = candidate;
            break;
          }
        }

        await tx.employee.create({
          data: {
            organizationId: organization.id,
            userId: user.id,
            employeeCode,
            firstName,
            lastName,
            email,
            employmentType: "FULL_TIME",
            status: "ACTIVE",
            primaryLocationId: location.id,
            locations: { create: [{ locationId: location.id, isPrimary: true }] },
          },
        });

        return { organization: organization.name, location: location.name };
      },
      { isolationLevel: "Serializable", timeout: 20000, maxWait: 5000 },
    );

    logEvent("info", "bootstrap_admin_created", { requestId, role: "ADMIN" });
    return jsonOk({ ...created, email, redirectTo: "/login" }, 201);
  } catch (error) {
    const response = jsonError(error, requestId);
    if (error instanceof ApiError) {
      logEvent("warn", "bootstrap_admin_failed", {
        requestId,
        status: error.status,
        code: error.code,
      });
    } else {
      logEvent("error", "bootstrap_admin_failed", {
        requestId,
        message: error instanceof Error ? error.message.slice(0, 300) : "Unknown error",
      });
    }
    return response;
  }
}
