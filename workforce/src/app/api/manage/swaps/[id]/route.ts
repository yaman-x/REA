import { assertExists, jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { getSwapRequestDetail } from "@/lib/swap-service";

export const GET = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const detail = await getSwapRequestDetail(
      id,
      session.employee.organizationId,
      session.organizationTimezone,
    );
    assertExists(detail, 404, "That swap request could not be found.", "not_found");
    return jsonOk(detail);
  },
);
