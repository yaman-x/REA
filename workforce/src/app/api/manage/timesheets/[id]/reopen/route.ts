import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { reopenTimesheet } from "@/lib/timesheet-service";

/** Reopen an approved timesheet. The reason is audited. */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const entry = await reopenTimesheet(session, id, body);
    return jsonOk({ entryId: entry.id, status: entry.status });
  },
);
