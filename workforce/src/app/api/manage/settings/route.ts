import { assert, jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { AVAILABILITY_ENFORCEMENT } from "@/lib/domain";
import { getSchedulingPolicy } from "@/lib/queries";

/**
 * Update the organization's availability policy. Only the manager's own
 * organization is touched; the organization id always comes from the session.
 */
export const PATCH = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const organizationId = session.employee.organizationId;
  const body = await readJsonObject(request);

  const data: {
    availabilityEnforcement?: string;
    allowOverride?: boolean;
    requireOverrideNote?: boolean;
    timeOffBlocksAssignment?: boolean;
    minimumStaffPerDay?: number;
    minimumRestMinutes?: number;
    maxWeeklyMinutes?: number;
  } = {};

  if ("availabilityEnforcement" in body) {
    const value = body.availabilityEnforcement;
    assert(
      value === AVAILABILITY_ENFORCEMENT.STRICT ||
        value === AVAILABILITY_ENFORCEMENT.WARN ||
        value === AVAILABILITY_ENFORCEMENT.OFF,
      400,
      "Choose a valid enforcement rule.",
      "validation_failed",
    );
    data.availabilityEnforcement = value;
  }

  for (const field of ["allowOverride", "requireOverrideNote", "timeOffBlocksAssignment"] as const) {
    if (field in body) {
      assert(typeof body[field] === "boolean", 400, `${field} must be true or false.`, "validation_failed");
      data[field] = body[field] as boolean;
    }
  }

  if ("minimumStaffPerDay" in body) {
    const value = Number(body.minimumStaffPerDay);
    assert(
      Number.isInteger(value) && value >= 0 && value <= 100,
      400,
      "Minimum staff per day must be a whole number between 0 and 100.",
      "validation_failed",
    );
    data.minimumStaffPerDay = value;
  }

  if ("minimumRestMinutes" in body) {
    const value = Number(body.minimumRestMinutes);
    assert(
      Number.isInteger(value) && value >= 0 && value <= 1440,
      400,
      "Minimum rest must be a whole number of minutes between 0 and 1440.",
      "validation_failed",
    );
    data.minimumRestMinutes = value;
  }

  if ("maxWeeklyMinutes" in body) {
    const value = Number(body.maxWeeklyMinutes);
    assert(
      Number.isInteger(value) && value >= 0 && value <= 10080,
      400,
      "Maximum weekly minutes must be a whole number between 0 and 10080.",
      "validation_failed",
    );
    data.maxWeeklyMinutes = value;
  }

  assert(Object.keys(data).length > 0, 400, "No supported changes were provided.", "validation_failed");

  await getSchedulingPolicy(organizationId); // ensure the row exists
  const policy = await prisma.schedulingPolicy.update({
    where: { organizationId },
    data,
  });

  return jsonOk({
    policy: {
      availabilityEnforcement: policy.availabilityEnforcement,
      allowOverride: policy.allowOverride,
      requireOverrideNote: policy.requireOverrideNote,
      timeOffBlocksAssignment: policy.timeOffBlocksAssignment,
      minimumStaffPerDay: policy.minimumStaffPerDay,
      minimumRestMinutes: policy.minimumRestMinutes,
      maxWeeklyMinutes: policy.maxWeeklyMinutes,
    },
    message: "Scheduling rules updated. New assignments use these rules immediately.",
  });
});
