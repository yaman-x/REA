import { ApiError, jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { updateAnnouncement } from "@/lib/notifications";

/** Edit an announcement. The new audience is notified with a new version. */
export const PATCH = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    try {
      const result = await updateAnnouncement(session, id, body);
      if (!result) return jsonOk({ updated: false }, 404);
      return jsonOk({ id: result.announcement.id, recipients: result.recipients });
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : "Could not update the announcement.", "validation_failed");
    }
  },
);
