import "server-only";

import { Prisma } from "@prisma/client";

import { ApiError } from "@/lib/api";
import { hashPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isValidTimezone } from "@/lib/time";

const EMPLOYMENT_TYPES = new Set(["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY"]);
const EMPLOYEE_STATUSES = new Set(["ACTIVE", "ON_LEAVE", "TERMINATED"]);
const ROLES = new Set(["EMPLOYEE", "MANAGER", "ADMIN"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LIST_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  employmentType: true,
  status: true,
  hireDate: true,
  displayTimezone: true,
  createdAt: true,
  primaryLocation: { select: { id: true, name: true, timezone: true } },
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  manager: { select: { id: true, firstName: true, lastName: true } },
  user: { select: { id: true, email: true, role: true } },
} satisfies Prisma.EmployeeSelect;

export type EmployeeListFilters = {
  status?: string;
  locationId?: string;
  departmentId?: string;
  search?: string;
  page?: number;
  perPage?: number;
};

export async function listEmployees(organizationId: string, filters: EmployeeListFilters) {
  const page = Math.max(1, filters.page ?? 1);
  const perPage = Math.min(100, Math.max(1, filters.perPage ?? 50));
  const search = filters.search?.trim();

  const where: Prisma.EmployeeWhereInput = {
    organizationId,
    ...(filters.status && EMPLOYEE_STATUSES.has(filters.status) ? { status: filters.status } : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(filters.locationId
      ? {
          OR: [
            { primaryLocationId: filters.locationId },
            { locations: { some: { locationId: filters.locationId } } },
          ],
        }
      : {}),
    ...(search
      ? {
          AND: [
            {
              OR: [
                { firstName: { contains: search, mode: "insensitive" } },
                { lastName: { contains: search, mode: "insensitive" } },
                { employeeCode: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            },
          ],
        }
      : {}),
  };

  const [rows, total, locations, departments, positions] = await Promise.all([
    prisma.employee.findMany({
      where,
      select: LIST_SELECT,
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      skip: (page - 1) * perPage,
      take: perPage,
    }),
    prisma.employee.count({ where }),
    prisma.location.findMany({
      where: { organizationId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.department.findMany({
      where: { organizationId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.position.findMany({
      where: { organizationId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return {
    rows,
    total,
    page,
    perPage,
    pageCount: Math.max(1, Math.ceil(total / perPage)),
    options: { locations, departments, positions },
  };
}

type EmployeeRefs = {
  primaryLocationId?: string | null;
  departmentId?: string | null;
  positionId?: string | null;
  managerId?: string | null;
};

async function assertRefs(organizationId: string, refs: EmployeeRefs): Promise<void> {
  const checks: Promise<{ id: string } | null>[] = [];
  if (refs.primaryLocationId) {
    checks.push(
      prisma.location.findFirst({
        where: { id: refs.primaryLocationId, organizationId },
        select: { id: true },
      }),
    );
  }
  if (refs.departmentId) {
    checks.push(
      prisma.department.findFirst({
        where: { id: refs.departmentId, organizationId },
        select: { id: true },
      }),
    );
  }
  if (refs.positionId) {
    checks.push(
      prisma.position.findFirst({
        where: { id: refs.positionId, organizationId },
        select: { id: true },
      }),
    );
  }
  if (refs.managerId) {
    checks.push(
      prisma.employee.findFirst({
        where: { id: refs.managerId, organizationId },
        select: { id: true },
      }),
    );
  }
  const found = await Promise.all(checks);
  if (found.some((row) => row == null)) {
    throw new ApiError(404, "A referenced location, department, position or manager is not in this organization.", "not_found");
  }
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") {
    throw new ApiError(400, `${field} must be text.`, "validation_failed");
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new ApiError(400, `${field} is too long.`, "validation_failed");
  }
  return trimmed;
}

function requiredText(value: unknown, field: string, max: number): string {
  const text = optionalText(value, field, max);
  if (!text) {
    throw new ApiError(400, `${field} is required.`, "validation_failed", { [field]: "Required" });
  }
  return text;
}

function parseEnum(value: unknown, allowed: Set<string>, field: string, fallback: string): string {
  if (value == null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.has(value)) {
    throw new ApiError(400, `${field} has an unknown value.`, "validation_failed");
  }
  return value;
}

export async function createEmployee(input: {
  organizationId: string;
  body: Record<string, unknown>;
}) {
  const body = input.body;
  const employeeCode = requiredText(body.employeeCode, "Employee code", 40);
  const firstName = requiredText(body.firstName, "First name", 80);
  const lastName = requiredText(body.lastName, "Last name", 80);
  const email = optionalText(body.email, "Email", 200);
  if (email && !EMAIL_RE.test(email)) {
    throw new ApiError(400, "Enter a valid email address.", "validation_failed", { email: "Invalid email" });
  }
  const displayTimezone = optionalText(body.displayTimezone, "Display timezone", 60);
  if (displayTimezone && !isValidTimezone(displayTimezone)) {
    throw new ApiError(400, "Unknown timezone.", "validation_failed");
  }
  const hireDate =
    body.hireDate == null || body.hireDate === ""
      ? null
      : (() => {
          if (typeof body.hireDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.hireDate)) {
            throw new ApiError(400, "Hire date must be YYYY-MM-DD.", "validation_failed");
          }
          return new Date(`${body.hireDate}T12:00:00.000Z`);
        })();

  const data = {
    organizationId: input.organizationId,
    employeeCode,
    firstName,
    lastName,
    email,
    phone: optionalText(body.phone, "Phone", 40),
    hireDate,
    employmentType: parseEnum(body.employmentType, EMPLOYMENT_TYPES, "Employment type", "PART_TIME"),
    status: parseEnum(body.status, EMPLOYEE_STATUSES, "Status", "ACTIVE"),
    displayTimezone,
    primaryLocationId: optionalText(body.primaryLocationId, "Location", 100),
    departmentId: optionalText(body.departmentId, "Department", 100),
    positionId: optionalText(body.positionId, "Position", 100),
    managerId: optionalText(body.managerId, "Manager", 100),
  };
  await assertRefs(input.organizationId, data);

  const createLogin = body.createLogin === true;
  let login: { email: string; password: string; role: string } | null = null;
  if (createLogin) {
    const loginEmail = requiredText(body.loginEmail ?? email, "Login email", 200);
    if (!EMAIL_RE.test(loginEmail)) {
      throw new ApiError(400, "Enter a valid login email.", "validation_failed");
    }
    const password = requiredText(body.loginPassword, "Login password", 200);
    if (password.length < 10) {
      throw new ApiError(400, "Login password must have at least 10 characters.", "validation_failed");
    }
    login = {
      email: loginEmail,
      password,
      role: parseEnum(body.loginRole, ROLES, "Login role", "EMPLOYEE"),
    };
  }

  try {
    const employee = await prisma.$transaction(async (tx) => {
      let userId: string | null = null;
      if (login) {
        const user = await tx.user.create({
          data: {
            organizationId: input.organizationId,
            email: login.email,
            name: `${firstName} ${lastName}`.trim(),
            passwordHash: await hashPassword(login.password),
            role: login.role,
          },
        });
        userId = user.id;
      }
      const created = await tx.employee.create({
        data: {
          ...data,
          userId,
          ...(data.primaryLocationId
            ? { locations: { create: [{ locationId: data.primaryLocationId, isPrimary: true }] } }
            : {}),
        },
        select: LIST_SELECT,
      });
      return created;
    });
    return { employee, loginCreated: Boolean(login) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ApiError(
        409,
        "That employee code or email is already used in this organization.",
        "duplicate_employee",
      );
    }
    throw error;
  }
}

export async function updateEmployee(input: {
  organizationId: string;
  employeeId: string;
  body: Record<string, unknown>;
}) {
  const existing = await prisma.employee.findFirst({
    where: { id: input.employeeId, organizationId: input.organizationId },
    select: { id: true, employeeCode: true },
  });
  if (!existing) throw new ApiError(404, "That employee could not be found.", "not_found");

  const body = input.body;
  const data: Record<string, unknown> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has("employeeCode")) data.employeeCode = requiredText(body.employeeCode, "Employee code", 40);
  if (has("firstName")) data.firstName = requiredText(body.firstName, "First name", 80);
  if (has("lastName")) data.lastName = requiredText(body.lastName, "Last name", 80);
  if (has("email")) {
    const email = optionalText(body.email, "Email", 200);
    if (email && !EMAIL_RE.test(email)) {
      throw new ApiError(400, "Enter a valid email address.", "validation_failed");
    }
    data.email = email;
  }
  if (has("phone")) data.phone = optionalText(body.phone, "Phone", 40);
  if (has("employmentType")) {
    data.employmentType = parseEnum(body.employmentType, EMPLOYMENT_TYPES, "Employment type", "PART_TIME");
  }
  if (has("status")) data.status = parseEnum(body.status, EMPLOYEE_STATUSES, "Status", "ACTIVE");
  if (has("displayTimezone")) {
    const tz = optionalText(body.displayTimezone, "Display timezone", 60);
    if (tz && !isValidTimezone(tz)) throw new ApiError(400, "Unknown timezone.", "validation_failed");
    data.displayTimezone = tz;
  }
  if (has("hireDate")) {
    data.hireDate =
      body.hireDate == null || body.hireDate === ""
        ? null
        : typeof body.hireDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.hireDate)
          ? new Date(`${body.hireDate}T12:00:00.000Z`)
          : (() => {
              throw new ApiError(400, "Hire date must be YYYY-MM-DD.", "validation_failed");
            })();
  }
  if (has("primaryLocationId")) data.primaryLocationId = optionalText(body.primaryLocationId, "Location", 100);
  if (has("departmentId")) data.departmentId = optionalText(body.departmentId, "Department", 100);
  if (has("positionId")) data.positionId = optionalText(body.positionId, "Position", 100);
  if (has("managerId")) {
    const managerId = optionalText(body.managerId, "Manager", 100);
    if (managerId === existing.id) {
      throw new ApiError(400, "An employee cannot manage themselves.", "validation_failed");
    }
    data.managerId = managerId;
  }
  if (Object.keys(data).length === 0) {
    throw new ApiError(400, "No supported fields were sent.", "validation_failed");
  }
  await assertRefs(input.organizationId, data as EmployeeRefs);

  try {
    const updated = await prisma.employee.updateMany({
      where: { id: existing.id, organizationId: input.organizationId },
      data,
    });
    if (updated.count !== 1) throw new ApiError(404, "That employee could not be found.", "not_found");
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ApiError(409, "That employee code is already used.", "duplicate_employee");
    }
    throw error;
  }

  return prisma.employee.findFirstOrThrow({
    where: { id: existing.id, organizationId: input.organizationId },
    select: LIST_SELECT,
  });
}

function csvCell(value: unknown): string {
  if (value == null) return "";
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function employeeCsv(organizationId: string): Promise<{ csv: string; rows: number }> {
  const rows = await prisma.employee.findMany({
    where: { organizationId },
    select: LIST_SELECT,
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const header = [
    "employee_code",
    "first_name",
    "last_name",
    "email",
    "phone",
    "employment_type",
    "status",
    "hire_date",
    "location",
    "department",
    "position",
    "manager",
    "login_email",
    "login_role",
  ];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.employeeCode,
        row.firstName,
        row.lastName,
        row.email,
        row.phone,
        row.employmentType,
        row.status,
        row.hireDate ? row.hireDate.toISOString().slice(0, 10) : null,
        row.primaryLocation?.name,
        row.department?.name,
        row.position?.name,
        row.manager ? `${row.manager.firstName} ${row.manager.lastName}` : null,
        row.user?.email,
        row.user?.role,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return { csv: `${lines.join("\n")}\n`, rows: rows.length };
}
