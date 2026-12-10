import { ApiError, jsonOk, readJsonObject, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { getNotificationPreferences, setNotificationPreference } from "@/lib/notifications";

export const GET = withErrorHandling(async () => {
  const session = await requireApiEmployee();
  const preferences = await getNotificationPreferences(session);
  return jsonOk({ preferences });
});

/** Toggle one type. Critical types reject `enabled: false` server-side. */
export const PATCH = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);
  try {
    const preference = await setNotificationPreference(session, body.type, body.enabled);
    return jsonOk({ type: preference.notificationType, inAppEnabled: preference.inAppEnabled });
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "Could not save the preference.", "validation_failed");
  }
});
