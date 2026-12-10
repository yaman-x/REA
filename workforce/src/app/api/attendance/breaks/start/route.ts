import { jsonOk, readJsonObject, requireApiEmployee, requireString, withErrorHandling } from "@/lib/api";
import { startBreak } from "@/lib/attendance-service";

export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiEmployee();
  const body = await readJsonObject(request);
  const breakTypeId = requireString(body.breakTypeId, "Break type", { max: 100 });

  const result = await startBreak({ session, breakTypeId });

  return jsonOk(
    {
      breakId: result.breakId,
      breakType: result.breakType,
      startedAt: result.startedAt,
      message: `${result.breakType.name} started.`,
    },
    201,
  );
});
