import "server-only";

import type { Prisma } from "@prisma/client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cache } from "react";

import { prisma } from "@/lib/db";
import { ROLES } from "@/lib/domain";
import { sessionTtlHours } from "@/lib/env";
import { businessDate } from "@/lib/time";

const scryptAsync = promisify(scrypt);

export const SESSION_COOKIE = "wf_session";
const SCRYPT_KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, SCRYPT_KEYLEN)) as Buffer;
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const derived = (await scryptAsync(password, salt, SCRYPT_KEYLEN)) as Buffer;
  const expected = Buffer.from(hash, "hex");
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(derived, expected);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Opaque, database-backed sessions: the cookie holds a random 256-bit token and
 * the database stores only its SHA-256 hash. There is no signing secret to
 * rotate. To end every session at once, delete Session rows; to shorten the
 * window, deploy a smaller SESSION_TTL_HOURS. Existing sessions keep their
 * original expiry, so a TTL change never signs everyone out mid-day.
 */
export async function createSession(userId: string, userAgent?: string | null): Promise<string> {
  const ttlMs = sessionTtlHours() * 60 * 60 * 1000;
  const token = randomBytes(32).toString("base64url");
  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + ttlMs),
      userAgent: userAgent?.slice(0, 200) ?? null,
    },
  });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(ttlMs / 1000),
  });
  return token;
}

export async function destroyCurrentSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }
  store.delete(SESSION_COOKIE);
}

const EMPLOYEE_INCLUDE = {
  organization: true,
  primaryLocation: true,
  department: true,
  position: true,
  manager: { select: { id: true, firstName: true, lastName: true, email: true } },
  locations: { include: { location: true } },
} satisfies Prisma.EmployeeInclude;

export type EmployeeRecord = Prisma.EmployeeGetPayload<{ include: typeof EMPLOYEE_INCLUDE }>;

export type AuthenticatedUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  organizationId: string;
};

export type EmployeeSession = {
  sessionId: string;
  user: AuthenticatedUser;
  employee: EmployeeRecord;
  organizationName: string;
  organizationTimezone: string;
  timezone: string;
  locationIds: string[];
  today: string;
  now: Date;
};

/**
 * Resolve the current session, or null when unauthenticated/expired.
 * Cached per request so the layout, page and metadata share one lookup.
 */
export const getSession = cache(async function getSession(): Promise<EmployeeSession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: { include: { employee: { include: EMPLOYEE_INCLUDE } } },
    },
  });

  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }

  const { user } = session;
  const employee = user.employee;
  if (!employee) return null;
  if (employee.status === "TERMINATED") return null;
  if (employee.organizationId !== user.organizationId) return null;

  const now = new Date();
  const timezone =
    employee.displayTimezone ||
    employee.primaryLocation?.timezone ||
    employee.organization.timezone;

  const locationIds = Array.from(
    new Set([
      ...employee.locations.map((entry) => entry.locationId),
      ...(employee.primaryLocationId ? [employee.primaryLocationId] : []),
    ]),
  );

  return {
    sessionId: session.id,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      organizationId: user.organizationId,
    },
    employee,
    organizationName: employee.organization.name,
    organizationTimezone: employee.organization.timezone,
    timezone,
    locationIds,
    today: businessDate(now, timezone),
    now,
  };
});

/** Page guard: redirect unauthenticated visitors to the sign-in screen. */
export async function requireEmployee(returnTo?: string): Promise<EmployeeSession> {
  const session = await getSession();
  if (!session) {
    const target = returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login";
    redirect(target);
  }
  return session;
}

export function isManagerRole(role: string): boolean {
  return role === ROLES.MANAGER || role === ROLES.ADMIN;
}

/**
 * Manager-only page guard. Employees are redirected to their own dashboard,
 * never shown a manager screen or a "forbidden" page that leaks its existence.
 */
export async function requireManager(returnTo?: string): Promise<EmployeeSession> {
  const session = await requireEmployee(returnTo);
  if (!isManagerRole(session.user.role)) redirect("/app");
  return session;
}

export function employeeDisplayName(employee: EmployeeRecord): string {
  return `${employee.firstName} ${employee.lastName}`.trim();
}

export function employeeInitials(employee: EmployeeRecord): string {
  const first = employee.firstName.trim().charAt(0);
  const last = employee.lastName.trim().charAt(0);
  return `${first}${last}`.toUpperCase() || "?";
}
