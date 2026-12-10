import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { expireAnnouncement } from "@/lib/notifications";

/** Expire now. The announcement disappears from employee feeds. */
export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const announcement = await expireAnnouncement(session, id);
    if (!announcement) return jsonOk({ expired: false }, 404);
    return jsonOk({ id: announcement.id, expiresAt: announcement.expiresAt });
  },
);
