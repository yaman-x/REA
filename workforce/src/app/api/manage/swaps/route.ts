import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { getManagerSwapQueue } from "@/lib/queries";
import { SWAP_STATUSES } from "@/lib/domain";

const STATUSES = new Set<string>(Object.values(SWAP_STATUSES));

export const GET = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const data = await getManagerSwapQueue(session, {
    status: statusParam && STATUSES.has(statusParam) ? statusParam : "open",
    locationId: url.searchParams.get("locationId") ?? undefined,
    departmentId: url.searchParams.get("departmentId") ?? undefined,
    employeeId: url.searchParams.get("employeeId") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  return jsonOk(data);
});
