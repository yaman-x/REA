import { jsonOk, readJsonObject, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { flagTimesheet } from "@/lib/timesheet-service";

/** Employees can flag a discrepancy but never edit their own hours. */
export const POST = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiEmployee();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const entry = await flagTimesheet(session, id, body);
    return jsonOk({
      entryId: entry.id,
      flagged: true,
      message: "Flag sent to your manager. Your hours were not changed.",
    });
  },
);
