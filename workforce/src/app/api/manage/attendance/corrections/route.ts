import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { getManagerCorrectionQueue } from "@/lib/attendance-service";

export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "PENDING";
  const queue = await getManagerCorrectionQueue(session, status);
  return jsonOk({
    status: queue.status,
    counts: queue.counts,
    rows: queue.rows.map((row) => ({
      id: row.id,
      field: row.field,
      reason: row.reason,
      explanation: row.explanation,
      originalValue: row.originalValue,
      proposedValue: row.proposedValue,
      status: row.status,
      createdAt: row.createdAt,
      employee: row.employee,
      attendance: row.attendance,
      reviewerName: row.reviewerName,
      reviewedAt: row.reviewedAt,
      decisionNote: row.decisionNote,
      events: row.events,
    })),
  });
});
