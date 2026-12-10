import { assertExists, jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { getEligibleColleagues } from "@/lib/swap-service";

/** Colleagues and exchange shifts that pass the server-side swap rules. */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const url = new URL(request.url);
  const shiftId = url.searchParams.get("shiftId");
  assertExists(shiftId, 400, "Choose one of your shifts first.", "validation_failed");

  const shift = await prisma.shift.findFirst({
    where: {
      id: shiftId,
      organizationId: session.employee.organizationId,
      employeeId: session.employee.id,
    },
    select: { id: true },
  });
  assertExists(shift, 404, "That shift could not be found.", "not_found");

  const data = await getEligibleColleagues({
    organizationId: session.employee.organizationId,
    organizationTimezone: session.organizationTimezone,
    offeredShiftId: shift.id,
    requesterEmployeeId: session.employee.id,
  });

  return jsonOk(data);
});
