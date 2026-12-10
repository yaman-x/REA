import { jsonOk, requireApiManager, withErrorHandling } from "@/lib/api";
import { cancelShift } from "@/lib/schedule-service";

/** Cancel one shift, close open swap requests and notify the employee. */
export const POST = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const result = await cancelShift({
      organizationId: session.employee.organizationId,
      shiftId: id,
    });
    return jsonOk({ ...result, message: "Shift cancelled. The employee was notified." });
  },
);
