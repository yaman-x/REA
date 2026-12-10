import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { updateOvertimePolicy } from "@/lib/timesheet-service";

/** Update a policy in place. Past entries keep their own snapshot. */
export const PATCH = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const policy = await updateOvertimePolicy(session, id, body);
    return jsonOk(policy);
  },
);
