import { jsonOk, readJsonObject, requireApiManager, withErrorHandling } from "@/lib/api";
import { createOvertimePolicy, listOvertimePolicies } from "@/lib/timesheet-service";

export const GET = withErrorHandling(async () => {
  const session = await requireApiManager();
  const policies = await listOvertimePolicies(session);
  return jsonOk({ policies });
});

export const POST = withErrorHandling(async (request: Request) => {
  const session = await requireApiManager();
  const body = await readJsonObject(request);
  const policy = await createOvertimePolicy(session, body);
  return jsonOk(policy, 201);
});
