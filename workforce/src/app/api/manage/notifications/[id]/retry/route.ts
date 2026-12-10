import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { retryNotification } from "@/lib/notifications";

/** Reset a failed notification and try delivery again. */
export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const result = await retryNotification(session.employee.organizationId, id);
    if (!result) return jsonOk({ retried: false }, 404);
    return jsonOk({ retried: true, ...result });
  },
);
