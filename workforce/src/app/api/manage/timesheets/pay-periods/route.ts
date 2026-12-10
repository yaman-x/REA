import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { createPayPeriod, listPayPeriods } from "@/lib/timesheet-service";

export const GET = withErrorHandling(async () => {
  const session = await requireApiManager();
  const periods = await listPayPeriods(session);
  return jsonOk({
    periods: periods.map((period) => ({
      id: period.id,
      startDate: period.startDate,
      endDate: period.endDate,
      status: period.status,
      entries: period._count.entries,
    })),
  });
});

export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  const period = await createPayPeriod(session, { startDate: body.startDate, endDate: body.endDate });
  return jsonOk(period, 201);
});
