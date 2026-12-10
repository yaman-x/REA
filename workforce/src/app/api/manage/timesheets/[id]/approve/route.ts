import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { approveTimesheet } from "@/lib/timesheet-service";

/** Approve and lock one timesheet entry. */
export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const entry = await approveTimesheet(session, id);
    return jsonOk({ entryId: entry.id, status: entry.status, approvedAt: entry.approvedAt });
  },
);
