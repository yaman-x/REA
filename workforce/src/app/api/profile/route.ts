import { assert, jsonOk, readJsonObject, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { isValidTimezone } from "@/lib/time";

/**
 * Only contact details and an optional display timezone are employee-editable.
 * Employment fields (status, position, department, location, pay, permissions)
 * are intentionally absent from this handler.
 */
export const PATCH = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);

  const data: { phone?: string | null; email?: string | null; displayTimezone?: string | null; avatarUrl?: string | null } = {};

  if ("phone" in body) {
    const value = body.phone;
    assert(value === null || typeof value === "string", 400, "Phone must be text.", "validation_failed");
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed.length > 40) {
      assert(false, 400, "Phone number is too long.", "validation_failed");
    }
    if (trimmed.length > 0 && !/^[+()\d\s.\-]{6,40}$/.test(trimmed)) {
      assert(false, 400, "Enter a valid phone number.", "validation_failed");
    }
    data.phone = trimmed || null;
  }

  if ("email" in body) {
    const value = body.email;
    assert(value === null || typeof value === "string", 400, "Email must be text.", "validation_failed");
    const trimmed = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (trimmed.length > 200) {
      assert(false, 400, "Email address is too long.", "validation_failed");
    }
    if (trimmed.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
      assert(false, 400, "Enter a valid email address.", "validation_failed");
    }
    data.email = trimmed || null;
  }

  if ("displayTimezone" in body) {
    const value = body.displayTimezone;
    assert(value === null || typeof value === "string", 400, "Invalid time zone.", "validation_failed");
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed.length === 0) {
      data.displayTimezone = null;
    } else {
      assert(isValidTimezone(trimmed), 400, "That time zone is not recognized.", "validation_failed");
      data.displayTimezone = trimmed;
    }
  }

  if ("avatarUrl" in body) {
    // No file storage is configured in this deployment; only allow clearing.
    const value = body.avatarUrl;
    assert(value === null || value === "", 400, "Photo storage is not configured.", "unsupported");
    data.avatarUrl = null;
  }

  assert(Object.keys(data).length > 0, 400, "No supported changes were provided.", "validation_failed");

  const updated = await prisma.employee.update({
    where: { id: session.employee.id },
    data,
    select: {
      id: true,
      phone: true,
      email: true,
      displayTimezone: true,
      employeeCode: true,
      status: true,
      positionId: true,
      departmentId: true,
      primaryLocationId: true,
    },
  });

  return jsonOk({
    phone: updated.phone,
    email: updated.email,
    displayTimezone: updated.displayTimezone,
    message: "Profile updated.",
  });
});
