import {
  assert,
  jsonOk,
  readJsonObject,
  requireApiManager,
  requireString,
  withErrorHandling,
} from "@/lib/api";
import { managerReplaceShift } from "@/lib/swap-service";

/** Manager-assisted replacement: validated and applied in one transaction. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);

  const shiftId = requireString(body.shiftId, "Shift", { max: 60 });
  const replacementEmployeeId = requireString(body.replacementEmployeeId, "Replacement employee", {
    max: 60,
  });
  const note =
    body.note == null || body.note === "" ? null : requireString(body.note, "Note", { max: 500 });
  assert(replacementEmployeeId !== session.employee.id || session.user.role === "ADMIN", 400, "Choose another employee.", "validation_failed");

  const result = await managerReplaceShift({
    organizationId: session.employee.organizationId,
    organizationTimezone: session.organizationTimezone,
    shiftId,
    replacementEmployeeId,
    reviewerId: session.user.id,
    reviewerEmployeeId: session.employee.id,
    reviewerName: `${session.employee.firstName} ${session.employee.lastName}`.trim(),
    reviewerRole: session.user.role,
    note,
  });

  return jsonOk(result, 201);
});
