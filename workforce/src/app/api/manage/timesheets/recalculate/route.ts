import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { recalculateTimesheets } from "@/lib/timesheet-service";

/** Rebuild entries from attendance. Idempotent; approved rows are locked. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  const result = await recalculateTimesheets(session, body);
  return jsonOk(result);
});
