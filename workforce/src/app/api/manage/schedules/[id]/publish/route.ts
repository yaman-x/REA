import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { publishSchedule } from "@/lib/schedule-service";

/**
 * Publish a draft schedule. Concurrent publishes: one wins, the others report
 * `alreadyPublished` and create no further notifications.
 */
export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const result = await publishSchedule({
      organizationId: session.employee.organizationId,
      scheduleId: id,
    });
    return jsonOk({
      ...result,
      message: result.published
        ? "Schedule published. Employees were notified."
        : "This schedule was already published.",
    });
  },
);
