import { ApiError, jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { prisma } from "@/lib/db";
import { createAnnouncement } from "@/lib/notifications";

export const GET = withErrorHandling(async () => {
  const session = await requireApiManager();
  const announcements = await prisma.announcement.findMany({
    where: { organizationId: session.employee.organizationId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return jsonOk({ announcements });
});

/** Create an announcement and fan it out to the resolved audience. */
export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  try {
    const result = await createAnnouncement(session, {
      title: body.title,
      body: body.body,
      targetType: body.targetType,
      targetValue: body.targetValue,
      expiresAt: body.expiresAt,
    });
    return jsonOk(
      {
        id: result.announcement.id,
        recipients: result.recipients,
        targetType: result.announcement.targetType,
        targetValue: result.announcement.targetValue,
      },
      201,
    );
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "Could not create the announcement.", "validation_failed");
  }
});
