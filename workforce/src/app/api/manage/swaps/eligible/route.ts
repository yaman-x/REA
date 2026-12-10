import { assertExists, jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { getEligibleColleagues } from "@/lib/swap-service";

/** Eligible replacements for a manager-assisted replacement. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const shiftId = url.searchParams.get("shiftId");
  assertExists(shiftId, 400, "Choose a shift first.", "validation_failed");

  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, organizationId: session.employee.organizationId },
    select: { id: true, employeeId: true },
  });
  assertExists(shift, 404, "That shift could not be found.", "not_found");

  const data = await getEligibleColleagues({
    organizationId: session.employee.organizationId,
    organizationTimezone: session.organizationTimezone,
    offeredShiftId: shift.id,
    requesterEmployeeId: shift.employeeId,
  });

  return jsonOk(data);
});
