import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { setPayPeriodStatus } from "@/lib/timesheet-service";

/** Close or reopen a pay period. Closing blocks recalculation and edits. */
export const PATCH = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const period = await setPayPeriodStatus(session, id, body.status);
    return jsonOk({ id: period.id, status: period.status });
  },
);
