import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { getTimesheetDetail, updateTimesheet } from "@/lib/timesheet-service";

export const GET = withErrorHandling(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const data = await getTimesheetDetail(session, id);
    return jsonOk({
      entry: data.entry,
      attendance: data.attendance.map((record) => ({
        id: record.id,
        businessDate: record.businessDate,
        clockInAt: record.clockInAt,
        clockOutAt: record.clockOutAt,
        scheduledStartAt: record.scheduledStartAt,
        scheduledEndAt: record.scheduledEndAt,
        shiftBreakMinutes: record.shift?.breakMinutes ?? 0,
        breaks: record.breaks.map((entry) => ({
          id: entry.id,
          startedAt: entry.startedAt,
          endedAt: entry.endedAt,
          paid: entry.breakType?.paid ?? false,
          typeName: entry.breakType?.name ?? "Break",
        })),
      })),
    });
  },
);

/** Correct a draft or pending entry. Every field edit needs a reason. */
export const PATCH = withErrorHandling(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const session = await requireApiManager();
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const entry = await updateTimesheet(session, id, body);
    return jsonOk({
      entryId: entry.id,
      status: entry.status,
      regularMinutes: entry.regularMinutes,
      overtimeMinutes: entry.overtimeMinutes,
      breakMinutesDeducted: entry.breakMinutesDeducted,
    });
  },
);
