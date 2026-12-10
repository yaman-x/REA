import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { getNotificationFailures } from "@/lib/notifications";

/** Failed deliveries and the pending backlog for this organization. */
export const GET = withErrorHandling(async () => {
  const session = await requireApiManager();
  const data = await getNotificationFailures(session);
  return jsonOk({
    pending: data.pending,
    failures: data.rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      employeeName: `${row.employee.firstName} ${row.employee.lastName}`,
      attempts: row.attempts,
      lastError: row.lastError,
      createdAt: row.createdAt,
      log: row.deliveryLog.map((entry) => ({
        attempt: entry.attemptNumber,
        status: entry.status,
        error: entry.errorMessage,
        at: entry.attemptedAt,
      })),
    })),
  });
});
