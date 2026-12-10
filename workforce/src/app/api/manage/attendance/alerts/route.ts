import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { sendAttendanceAlerts } from "@/lib/attendance-service";

/** Send today's missed clock-in and missing clock-out alerts (deduplicated). */
export const POST = withErrorHandling(async () => {
  const session = await requireApiManager();
  const result = await sendAttendanceAlerts(session);
  return jsonOk(result);
});
