import { jsonOk, notFound, requireApiManager, withErrorHandling } from "@/lib/api";
import { getManagerAttendanceDetail } from "@/lib/attendance-service";
import { ApiError } from "@/lib/api";

/** One attendance session with breaks, metrics, exceptions and correction history. */
export const GET = withErrorHandling(async (_request: Request, context: { params: Promise<{ id: string }> }) => {
  const session = await requireApiManager();
  const { id } = await context.params;
  try {
    const detail = await getManagerAttendanceDetail(session, id);
    return jsonOk({
      record: detail.record,
      metrics: detail.metrics,
      status: detail.status,
      exceptions: detail.exceptions,
      corrections: detail.corrections,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound("That attendance record could not be found.");
    throw error;
  }
});
