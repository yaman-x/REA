import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { rejectTimesheet } from "@/lib/timesheet-service";

/** Reject with a required explanation; the entry goes back for correction. */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const entry = await rejectTimesheet(session, id, body);
    return jsonOk({ entryId: entry.id, status: entry.status, reason: entry.rejectionReason });
  },
);
