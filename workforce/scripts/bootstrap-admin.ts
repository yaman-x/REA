/**
 * One-time first-account bootstrap for an empty production database.
 *
 * The demo seed refuses to run in production, and the app has no public sign-up
 * (an open registration form on a scheduling app would let anyone create an
 * account). This script creates the first organization, one location, and an
 * ADMIN user with its linked employee record, which sign-in requires.
 *
 * Safety rules:
 * - It refuses to run when the database already has any user, so it cannot add
 *   a second admin to a live database.
 * - The password is not accepted as a command-line argument. Set
 *   BOOTSTRAP_PASSWORD or let the script ask for it without echoing.
 * - It deletes nothing. Re-running after a successful run exits with an error.
 *
 * Run it from the workforce/ directory, where DATABASE_URL is available:
 *
 *   BOOTSTRAP_EMAIL=you@company.com BOOTSTRAP_NAME="Maya Chen" \
 *     npm run bootstrap:admin
 *
 * Optional: BOOTSTRAP_ORG_NAME (default "My Organization"),
 * BOOTSTRAP_ORG_TIMEZONE (default "America/New_York"),
 * BOOTSTRAP_LOCATION_NAME (default "Main Location").
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { createInterface } from "node:readline";

const prisma = new PrismaClient();
const MIN_PASSWORD_LENGTH = 12;

/** Same format as src/lib/auth.ts so the login route can verify it. */
function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

function env(name: string, fallback?: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`${name} is required.`);
}

/** Ask for a password without printing it on screen. */
async function promptHidden(label: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const writable = rl as unknown as { _writeToOutput: (value: string) => void };
  const original = writable._writeToOutput.bind(rl);
  writable._writeToOutput = (value: string) => {
    // Keep the trailing newline so the next line starts cleanly.
    if (value.includes("\n") || value.includes("\r")) original("\n");
  };
  process.stdout.write(label);
  try {
    const answer = await new Promise<string>((resolve) => rl.question("", resolve));
    process.stdout.write("\n");
    return answer.trim();
  } finally {
    rl.close();
  }
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env.BOOTSTRAP_PASSWORD;
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) {
    throw new Error("BOOTSTRAP_PASSWORD is required when there is no terminal to type into.");
  }
  const first = await promptHidden("Password (hidden): ");
  const second = await promptHidden("Type the password again: ");
  if (first !== second) throw new Error("The two passwords do not match. Nothing was created.");
  return first;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    throw new Error('BOOTSTRAP_NAME must be a first name and a last name, for example "Maya Chen".');
  }
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

async function main() {
  const email = env("BOOTSTRAP_EMAIL").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("BOOTSTRAP_EMAIL is not an email address.");
  }
  const name = env("BOOTSTRAP_NAME");
  const { firstName, lastName } = splitName(name);
  const organizationName = env("BOOTSTRAP_ORG_NAME", "My Organization");
  const organizationTimezone = env("BOOTSTRAP_ORG_TIMEZONE", "America/New_York");
  const locationName = env("BOOTSTRAP_LOCATION_NAME", "Main Location");

  const password = await readPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `The password must have at least ${MIN_PASSWORD_LENGTH} characters. Nothing was created.`,
    );
  }

  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    throw new Error(
      `Refusing to create a first account: the database already has ${existingUsers} user(s). ` +
        "Sign in with an existing account. To reset access, change that user's password instead.",
    );
  }

  const organization =
    (await prisma.organization.findFirst({ orderBy: { createdAt: "asc" } })) ??
    (await prisma.organization.create({
      data: { name: organizationName, timezone: organizationTimezone },
    }));

  const location = await prisma.location.create({
    data: { organizationId: organization.id, name: locationName, timezone: organization.timezone },
  });

  const user = await prisma.user.create({
    data: {
      organizationId: organization.id,
      email,
      name,
      passwordHash: hashPassword(password),
      role: "ADMIN",
    },
  });

  await prisma.employee.create({
    data: {
      organizationId: organization.id,
      userId: user.id,
      employeeCode: "ADMIN-1",
      firstName,
      lastName,
      email,
      employmentType: "FULL_TIME",
      status: "ACTIVE",
      primaryLocationId: location.id,
      locations: { create: [{ locationId: location.id, isPrimary: true }] },
    },
  });

  console.log("First account created:");
  console.log(`  organization: ${organization.name} (${organization.timezone})`);
  console.log(`  location:     ${location.name}`);
  console.log(`  email:        ${email}`);
  console.log(`  role:         ADMIN`);
  console.log("Sign in with the email and password you gave. Change the password after the first sign-in.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
