import { jsonOk, requireApiEmployee, withErrorHandling } from "@/lib/api";
import { endBreak } from "@/lib/attendance-service";

export const POST = withErrorHandling(async () => {
  const session = await requireApiEmployee();
  const result = await endBreak({ session });

  return jsonOk({
    breakId: result.breakId,
    breakType: result.breakType,
    startedAt: result.startedAt,
    endedAt: result.endedAt,
    minutes: result.minutes,
    message: `${result.breakType.name} ended after ${result.minutes} minutes.`,
  });
});
