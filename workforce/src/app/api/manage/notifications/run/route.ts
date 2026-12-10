import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import {
  processNotificationQueue,
  runMissingClockOutAlerts,
  runUpcomingShiftReminders,
} from "@/lib/notifications";

/**
 * Manual run of the same jobs the worker script runs. Useful for demos and for
 * deployments that cannot schedule the worker yet.
 */
export const POST = withErrorHandling(async () => {
  const session = await requireApiManager();
  // A manager run is scoped to their organization. The worker script calls the
  // same functions without a scope, because it serves every tenant.
  const organizationId = session.employee.organizationId;
  const queue = await processNotificationQueue({ limit: 200, organizationId });
  const reminders = await runUpcomingShiftReminders(new Date(), organizationId);
  const missing = await runMissingClockOutAlerts(new Date(), organizationId);
  return jsonOk({ queue, reminders, missingClockOut: missing });
});
